from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect, Depends
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
from typing import Optional, List
import sqlite3
import hashlib
import secrets
import string
from datetime import datetime, timedelta, timezone
from contextlib import contextmanager
import os
import asyncio
import json

app = FastAPI()


# Background cleanup task: periodically remove expired messages
# async def _cleanup_loop():
#     while True:
#         try:
#             cleanup_expired_messages()
#         except Exception:
#             pass
#         await asyncio.sleep(30)


# @app.on_event("startup")
# async def _start_background_tasks():
#     asyncio.create_task(_cleanup_loop())

# Database setup
# Ensure the data directory exists (required when mounting a volume in Fly)
DB_DIR = os.path.join(os.path.dirname(__file__), "data")
if not os.path.exists(DB_DIR):
    os.makedirs(DB_DIR, exist_ok=True)

DB_NAME = os.path.join(DB_DIR, "chatapp.db")

@contextmanager
def get_db():
    conn = sqlite3.connect(DB_NAME)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
    finally:
        conn.close()

def init_db():
    with get_db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                usercode TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)
        
        conn.execute("""
            CREATE TABLE IF NOT EXISTS friendships (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user1_code TEXT NOT NULL,
                user2_code TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(user1_code, user2_code)
            )
        """)
        
        conn.execute("""
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                sender_code TEXT NOT NULL,
                receiver_code TEXT NOT NULL,
                message TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                expires_at TIMESTAMP NOT NULL,
                is_read INTEGER DEFAULT 0
            )
        """)
        
        conn.commit()

# Initialize database on startup
init_db()

# Models
class RegisterRequest(BaseModel):
    password: str

class LoginRequest(BaseModel):
    usercode: str
    password: str

class AddFriendRequest(BaseModel):
    friend_code: str

class SendMessageRequest(BaseModel):
    receiver_code: str
    message: str
    # Expiry expressed in minutes (to allow sub-hour granularities)
    expiry_minutes: Optional[int] = 1440
    # Legacy support for expiry_hours (optional)
    expiry_hours: Optional[int] = None

# WebSocket manager
class ConnectionManager:
    def __init__(self):
        self.active_connections: dict[str, WebSocket] = {}

    async def connect(self, usercode: str, websocket: WebSocket):
        await websocket.accept()
        self.active_connections[usercode] = websocket

    def disconnect(self, usercode: str):
        if usercode in self.active_connections:
            del self.active_connections[usercode]

    async def send_personal_message(self, message: dict, usercode: str):
        if usercode in self.active_connections:
            try:
                await self.active_connections[usercode].send_json(message)
            except:
                self.disconnect(usercode)

manager = ConnectionManager()

# Helper functions
def generate_usercode() -> str:
    """Generate a 6-digit numeric code"""
    return ''.join(secrets.choice(string.digits) for _ in range(6))

def hash_password(password: str) -> str:
    return hashlib.sha256(password.encode()).hexdigest()

def cleanup_expired_messages():
    """Delete expired messages"""
    with get_db() as conn:
        conn.execute("DELETE FROM messages WHERE expires_at < datetime('now')")
        conn.commit()

# API Routes
@app.post("/api/register")
async def register(req: RegisterRequest):
    if len(req.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters")
    
    usercode = generate_usercode()
    password_hash = hash_password(req.password)
    
    try:
        with get_db() as conn:
            conn.execute(
                "INSERT INTO users (usercode, password_hash) VALUES (?, ?)",
                (usercode, password_hash)
            )
            conn.commit()
        return {"usercode": usercode, "message": "Account created successfully"}
    except sqlite3.IntegrityError:
        # Retry with new code if collision (very rare)
        return await register(req)

@app.post("/api/login")
async def login(req: LoginRequest):
    password_hash = hash_password(req.password)
    
    with get_db() as conn:
        user = conn.execute(
            "SELECT * FROM users WHERE usercode = ? AND password_hash = ?",
            (req.usercode.upper(), password_hash)
        ).fetchone()
    
    if not user:
        raise HTTPException(status_code=401, detail="Invalid credentials")
    
    return {"usercode": req.usercode.upper(), "message": "Login successful"}

@app.post("/api/friends/add")
async def add_friend(req: AddFriendRequest, usercode: str):
    friend_code = req.friend_code.upper()
    usercode = usercode.upper()
    
    if friend_code == usercode:
        raise HTTPException(status_code=400, detail="Cannot add yourself")
    
    # Check if friend exists
    with get_db() as conn:
        friend = conn.execute("SELECT * FROM users WHERE usercode = ?", (friend_code,)).fetchone()
        if not friend:
            raise HTTPException(status_code=404, detail="User not found")
        
        # Add friendship (both directions)
        try:
            conn.execute(
                "INSERT INTO friendships (user1_code, user2_code) VALUES (?, ?)",
                (usercode, friend_code)
            )
            conn.execute(
                "INSERT INTO friendships (user1_code, user2_code) VALUES (?, ?)",
                (friend_code, usercode)
            )
            conn.commit()
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=400, detail="Already friends")
    
    return {"message": "Friend added successfully"}

@app.get("/api/friends")
async def get_friends(usercode: str):
    # Ensure expired messages are cleared so friend list reflects active messages only
    cleanup_expired_messages()

    with get_db() as conn:
        friends = conn.execute("""
            SELECT f.user2_code as usercode, 
                                     (SELECT message FROM messages 
                                        WHERE ((sender_code = f.user2_code AND receiver_code = f.user1_code) 
                                                     OR (sender_code = f.user1_code AND receiver_code = f.user2_code))
                                            AND expires_at > datetime('now')
                                        ORDER BY created_at DESC LIMIT 1) as last_message,
                                     (SELECT created_at FROM messages 
                                        WHERE ((sender_code = f.user2_code AND receiver_code = f.user1_code) 
                                                     OR (sender_code = f.user1_code AND receiver_code = f.user2_code))
                                            AND expires_at > datetime('now')
                                        ORDER BY created_at DESC LIMIT 1) as last_message_time,
                                     (SELECT COUNT(*) FROM messages 
                                        WHERE sender_code = f.user2_code AND receiver_code = f.user1_code 
                                            AND is_read = 0
                                            AND expires_at > datetime('now')) as unread_count
            FROM friendships f
            WHERE f.user1_code = ?
            ORDER BY last_message_time DESC
        """, (usercode.upper(),)).fetchall()
    
    out = []
    for friend in friends:
        f = dict(friend)
        if f.get('last_message_time'):
            try:
                # Ensure ISO format for client (treat DB value as UTC)
                dt = datetime.strptime(f['last_message_time'], '%Y-%m-%d %H:%M:%S')
                f['last_message_time'] = dt.replace(tzinfo=timezone.utc).isoformat()
            except Exception:
                # If parsing fails, leave as-is
                pass
        out.append(f)
    return out

@app.post("/api/messages/send")
async def send_message(req: SendMessageRequest, usercode: str):
    cleanup_expired_messages()
    
    receiver_code = req.receiver_code.upper()
    sender_code = usercode.upper()
    
    # Check if friends
    with get_db() as conn:
        friendship = conn.execute(
            "SELECT * FROM friendships WHERE user1_code = ? AND user2_code = ?",
            (sender_code, receiver_code)
        ).fetchone()
        
        if not friendship:
            raise HTTPException(status_code=403, detail="Not friends with this user")
        
        # Support either expiry_minutes or legacy expiry_hours
        if req.expiry_minutes is not None:
            expires_at = datetime.utcnow() + timedelta(minutes=req.expiry_minutes)
        elif req.expiry_hours is not None:
            expires_at = datetime.utcnow() + timedelta(hours=req.expiry_hours)
        else:
            expires_at = datetime.utcnow() + timedelta(minutes=1440)
        
        expires_at_str = expires_at.strftime('%Y-%m-%d %H:%M:%S')
        conn.execute(
            "INSERT INTO messages (sender_code, receiver_code, message, expires_at) VALUES (?, ?, ?, ?)",
            (sender_code, receiver_code, req.message, expires_at_str)
        )
        conn.commit()
        
        message_id = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
    
    # Send real-time notification via WebSocket
    await manager.send_personal_message({
        "type": "new_message",
        "sender": sender_code,
        "message": req.message,
        "timestamp": datetime.utcnow().replace(tzinfo=timezone.utc).isoformat()
    }, receiver_code)
    
    return {"message": "Message sent", "message_id": message_id}

@app.get("/api/messages")
async def get_messages(usercode: str, friend_code: str):
    cleanup_expired_messages()
    
    with get_db() as conn:
        # Mark messages as read
        conn.execute(
            "UPDATE messages SET is_read = 1 WHERE sender_code = ? AND receiver_code = ?",
            (friend_code.upper(), usercode.upper())
        )
        conn.commit()
        
        messages = conn.execute("""
            SELECT sender_code, receiver_code, message, created_at, expires_at
            FROM messages
            WHERE (sender_code = ? AND receiver_code = ?) 
               OR (sender_code = ? AND receiver_code = ?)
            ORDER BY created_at ASC
        """, (usercode.upper(), friend_code.upper(), friend_code.upper(), usercode.upper())).fetchall()
    
    out = []
    for msg in messages:
        m = dict(msg)
        # Normalize times to ISO format for client (use UTC)
        try:
            if m.get('created_at'):
                # DB stores created_at as 'YYYY-MM-DD HH:MM:SS' in UTC
                dt = datetime.strptime(m['created_at'], '%Y-%m-%d %H:%M:%S')
                m['created_at'] = dt.replace(tzinfo=timezone.utc).isoformat()
        except Exception:
            pass
        try:
            if m.get('expires_at'):
                dt = datetime.strptime(m['expires_at'], '%Y-%m-%d %H:%M:%S')
                m['expires_at'] = dt.replace(tzinfo=timezone.utc).isoformat()
        except Exception:
            pass
        out.append(m)
    return out

@app.delete("/api/conversations/{friend_code}")
async def delete_conversation(friend_code: str, usercode: str):
    with get_db() as conn:
        # Delete messages
        conn.execute(
            "DELETE FROM messages WHERE (sender_code = ? AND receiver_code = ?) OR (sender_code = ? AND receiver_code = ?)",
            (usercode.upper(), friend_code.upper(), friend_code.upper(), usercode.upper())
        )
        
        # Delete friendship
        conn.execute(
            "DELETE FROM friendships WHERE (user1_code = ? AND user2_code = ?) OR (user1_code = ? AND user2_code = ?)",
            (usercode.upper(), friend_code.upper(), friend_code.upper(), usercode.upper())
        )
        conn.commit()
    
    return {"message": "Conversation deleted"}

@app.websocket("/ws/{usercode}")
async def websocket_endpoint(websocket: WebSocket, usercode: str):
    try:
        await manager.connect(usercode.upper(), websocket)
        while True:
            data = await websocket.receive_text()
            # Keep connection alive
    except Exception as e:
        print(f"WebSocket error for {usercode}: {e}")
    finally:
        manager.disconnect(usercode.upper())

@app.get("/api/admin/stats")
async def get_admin_stats(usercode: str):
    """Get admin statistics - in production, check if user is admin"""
    with get_db() as conn:
        total_users = conn.execute("SELECT COUNT(*) as count FROM users").fetchone()['count']
        total_messages = conn.execute("SELECT COUNT(*) as count FROM messages WHERE expires_at > datetime('now')").fetchone()['count']
        
        # Count users who sent messages today
        active_today = conn.execute("""
            SELECT COUNT(DISTINCT sender_code) as count 
            FROM messages 
            WHERE date(created_at) = date('now')
        """).fetchone()['count']
    
    return {
        "total_users": total_users,
        "total_messages": total_messages,
        "active_today": active_today
    }

@app.delete("/api/account/delete")
async def delete_account(usercode: str):
    """Delete user account and all associated data"""
    with get_db() as conn:
        # Delete messages
        conn.execute(
            "DELETE FROM messages WHERE sender_code = ? OR receiver_code = ?",
            (usercode.upper(), usercode.upper())
        )
        
        # Delete friendships
        conn.execute(
            "DELETE FROM friendships WHERE user1_code = ? OR user2_code = ?",
            (usercode.upper(), usercode.upper())
        )
        
        # Delete user
        conn.execute("DELETE FROM users WHERE usercode = ?", (usercode.upper(),))
        conn.commit()
    
    return {"message": "Account deleted successfully"}

# Serve static files
app.mount("/static", StaticFiles(directory="."), name="static")

@app.get("/")
async def read_index():
    return FileResponse("index.html")

if __name__ == "__main__":
    import uvicorn
    import os
    port = int(os.environ.get("PORT", 8000))
    uvicorn.run(app, host="0.0.0.0", port=port)

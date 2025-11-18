# ChatApp - Temporary Messaging

A temporary messaging app where messages automatically expire after a set time (minutes/hours/days).

## Features

- **Anonymous Registration**: No email required, just password + unique 6-digit code
- **Temporary Messages**: Messages auto-delete after expiration
- **Real-time Chat**: WebSocket-based instant messaging
- **Friend System**: Add friends by their user code
- **Clean Design**: Modern, mobile-friendly interface
- **SQLite Database**: Lightweight local storage

## Local Development Setup

### 1. Install Dependencies

```bash
pip install -r requirements.txt
```

### 2. Run the Application

```bash
python main.py
```

The app will start at `http://localhost:8000`

### 3. Using the App

1. **Register**: Create account with password (min 6 chars)
2. **Save your code**: You'll get a 6-digit code - save it!
3. **Login**: Use your code and password
4. **Add Friends**: Click "Add" and enter friend's code
5. **Chat**: Click on a friend to start messaging
6. **Set Expiry**: Choose message lifetime (minutes/hours/days) before sending

## Project Structure

```
chatapp/
├── main.py              # FastAPI backend
├── index.html           # Main HTML
├── script.js            # Frontend logic
├── styles.css           # Styling
├── requirements.txt     # Python dependencies
├── chatapp.db          # SQLite database (auto-created)
└── README.md
```

## API Endpoints

- `POST /api/register` - Create account
- `POST /api/login` - Login
- `POST /api/friends/add` - Add friend
- `GET /api/friends` - Get friend list
- `POST /api/messages/send` - Send message
- `GET /api/messages` - Get conversation
- `DELETE /api/conversations/{code}` - Delete conversation
- `WebSocket /ws/{usercode}` - Real-time updates

## Deployment to Fly.io

### 1. Install Fly CLI

```bash
curl -L https://fly.io/install.sh | sh
```

### 2. Login to Fly

```bash
fly auth login
```

### 3. Create fly.toml

```toml
app = "chatapp-temporary"

[build]
  builder = "paketobuildpacks/builder:base"
  buildpacks = ["gcr.io/paketo-buildpacks/python"]

[env]
  PORT = "8000"

[[services]]
  internal_port = 8000
  protocol = "tcp"

  [[services.ports]]
    handlers = ["http"]
    port = 80

  [[services.ports]]
    handlers = ["tls", "http"]
    port = 443
```

### 4. Create Procfile

```
web: uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}
```

### 5. Deploy

```bash
fly launch
fly deploy
```

### 6. Add Persistent Volume (Optional)

To keep the database across deployments:

```bash
fly volumes create chatapp_data --size 1
```

Update fly.toml:
```toml
[mounts]
  source = "chatapp_data"
  destination = "/data"
```

Update main.py:
```python
DB_NAME = "/data/chatapp.db"
```

## Database Schema

### users
- id (INTEGER PRIMARY KEY)
- usercode (TEXT UNIQUE)
- password_hash (TEXT)
- created_at (TIMESTAMP)

### friendships
- id (INTEGER PRIMARY KEY)
- user1_code (TEXT)
- user2_code (TEXT)
- created_at (TIMESTAMP)

### messages
- id (INTEGER PRIMARY KEY)
- sender_code (TEXT)
- receiver_code (TEXT)
- message (TEXT)
- created_at (TIMESTAMP)
- expires_at (TIMESTAMP)
- is_read (INTEGER)

## Security Notes

- Passwords are hashed with SHA-256
- No personal information stored
- Messages auto-delete on expiration
- WebSocket connections authenticated by usercode

## Future Enhancements

- [ ] Image/file sharing
- [ ] Group chats
- [ ] Typing indicators
- [ ] Read receipts
- [ ] Message reactions
- [ ] Custom expiry times
- [ ] Account deletion
- [ ] Block users

## License

MIT

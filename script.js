// API Configuration
const API_BASE = window.location.origin;
let currentUser = null;
let currentChat = null;
let ws = null;

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    feather.replace();
    
    // Apply saved theme
    const savedTheme = safeStorage.get(localStorage, 'setting-theme', 'light') || 'light';
    applyTheme(savedTheme);
    
    // Check if logged in
    const savedUser = safeStorage.get(sessionStorage, 'userCode', null);
    if (savedUser) {
        currentUser = savedUser;
        showScreen('inbox-screen');
        loadFriends();
        connectWebSocket();
    }
});

// Helper utilities
function safeGetEl(id) {
    try { return document.getElementById(id); } catch (e) { return null; }
}

function safeQuery(selector) {
    try { return document.querySelector(selector); } catch (e) { return null; }
}

function safeOn(idOrEl, event, handler, options) {
    const el = typeof idOrEl === 'string' ? safeGetEl(idOrEl) : idOrEl;
    if (el) el.addEventListener(event, handler, options);
}

const inMemoryLocal = {};
const inMemorySession = {};
const safeStorage = {
    get(storage, key, fallback = null) {
        try {
            const val = storage.getItem(key);
            return val === null ? fallback : val;
        } catch (e) {
            // Storage access blocked, fallback to memory
            if (storage === localStorage) return (key in inMemoryLocal) ? inMemoryLocal[key] : fallback;
            if (storage === sessionStorage) return (key in inMemorySession) ? inMemorySession[key] : fallback;
            return fallback;
        }
    },
    set(storage, key, value) {
        try { storage.setItem(key, value); } catch (e) {
            if (storage === localStorage) inMemoryLocal[key] = value;
            if (storage === sessionStorage) inMemorySession[key] = value;
        }
    },
    remove(storage, key) {
        try { storage.removeItem(key); } catch (e) {
            if (storage === localStorage && key in inMemoryLocal) delete inMemoryLocal[key];
            if (storage === sessionStorage && key in inMemorySession) delete inMemorySession[key];
        }
    }
};

// Screen Management
function showScreen(screenId) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    const screenEl = safeGetEl(screenId);
    if (screenEl) screenEl.classList.add('active');
    feather.replace();
}

// Auth Handlers
safeOn('show-register', 'click', (e) => {
    e.preventDefault();
    showScreen('register-screen');
});

safeOn('show-login', 'click', (e) => {
    e.preventDefault();
    showScreen('login-screen');
});

safeOn('login-form', 'submit', async (e) => {
    e.preventDefault();
    const loginUserEl = safeGetEl('login-usercode');
    const loginPassEl = safeGetEl('login-password');
    const usercode = loginUserEl ? loginUserEl.value.toUpperCase() : '';
    const password = loginPassEl ? loginPassEl.value : '';
    
    try {
        const res = await fetch(`${API_BASE}/api/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ usercode, password })
        });
        
        if (!res.ok) {
            const error = await res.json();
            alert(error.detail || 'Login failed');
            return;
        }
        
        const data = await res.json();
        currentUser = data.usercode;
        safeStorage.set(sessionStorage, 'userCode', currentUser);
        showScreen('inbox-screen');
        loadFriends();
        connectWebSocket();
    } catch (err) {
        alert('Login error: ' + err.message);
    }
});

safeOn('register-form', 'submit', async (e) => {
    e.preventDefault();
    const registerPassEl = safeGetEl('register-password');
    const registerConfirmEl = safeGetEl('register-confirm');
    const password = registerPassEl ? registerPassEl.value : '';
    const confirm = registerConfirmEl ? registerConfirmEl.value : '';
    
    if (password !== confirm) {
        alert('Passwords do not match!');
        return;
    }
    
    if (password.length < 6) {
        alert('Password must be at least 6 characters');
        return;
    }
    
    try {
        const res = await fetch(`${API_BASE}/api/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password })
        });
        
        if (!res.ok) {
            const error = await res.json();
            alert(error.detail || 'Registration failed');
            return;
        }
        
        const data = await res.json();
        const generatedEl = safeGetEl('generated-code');
        if (generatedEl) generatedEl.textContent = data.usercode;
        const registerFormEl = safeGetEl('register-form');
        if (registerFormEl) registerFormEl.style.display = 'none';
        const userCodeDisplayEl = safeGetEl('user-code-display');
        if (userCodeDisplayEl) userCodeDisplayEl.style.display = 'block';
        safeStorage.set(sessionStorage, 'userCode', data.usercode);
    } catch (err) {
        alert('Registration error: ' + err.message);
    }
});

safeOn('goto-login-btn', 'click', () => {
    const code = safeStorage.get(sessionStorage, 'userCode', '');
    const loginUserEl = safeGetEl('login-usercode');
    if (loginUserEl && code) loginUserEl.value = code;
    const registerFormEl = safeGetEl('register-form');
    if (registerFormEl) registerFormEl.style.display = 'block';
    const userCodeDisplayEl = safeGetEl('user-code-display');
    if (userCodeDisplayEl) userCodeDisplayEl.style.display = 'none';
    showScreen('login-screen');
});

safeOn('logout-btn', 'click', () => {
    if (confirm('Are you sure you want to logout?')) {
        safeStorage.remove(sessionStorage, 'userCode');
        currentUser = null;
        if (ws) ws.close();
        showScreen('login-screen');
    }
});

// Menu Management
safeOn('menu-btn', 'click', () => {
    const sideMenu = safeGetEl('side-menu');
    if (sideMenu) sideMenu.classList.add('active');
    const menuUser = safeGetEl('menu-usercode');
    if (menuUser) menuUser.textContent = currentUser;
    const menuAvatar = safeGetEl('menu-avatar');
    if (menuAvatar && currentUser) menuAvatar.textContent = currentUser.substring(0, 2);
    feather.replace();
});

safeOn('close-menu', 'click', () => {
    const sideMenu = safeGetEl('side-menu');
    if (sideMenu) sideMenu.classList.remove('active');
});

const menuOverlayEl = document.querySelector('.menu-overlay');
if (menuOverlayEl) {
    menuOverlayEl.addEventListener('click', () => {
        const sideMenu = safeGetEl('side-menu');
        if (sideMenu) sideMenu.classList.remove('active');
    });
}

safeOn('menu-profile', 'click', () => {
    const sideMenu = safeGetEl('side-menu');
    if (sideMenu) sideMenu.classList.remove('active');
    showScreen('profile-screen');
    loadProfile();
});

safeOn('menu-settings', 'click', () => {
    const sideMenu = safeGetEl('side-menu');
    if (sideMenu) sideMenu.classList.remove('active');
    showScreen('settings-screen');
    loadSettings();
});

safeOn('menu-admin', 'click', () => {
    const sideMenu = safeGetEl('side-menu');
    if (sideMenu) sideMenu.classList.remove('active');
    showScreen('admin-screen');
    loadAdminStats();
});

safeOn('menu-about', 'click', () => {
    const sideMenu = safeGetEl('side-menu');
    if (sideMenu) sideMenu.classList.remove('active');
    showScreen('about-screen');
});

safeOn('menu-logout', 'click', () => {
    if (confirm('Are you sure you want to logout?')) {
        const sideMenu = safeGetEl('side-menu');
        if (sideMenu) sideMenu.classList.remove('active');
        safeStorage.remove(sessionStorage, 'userCode');
        currentUser = null;
        if (ws) ws.close();
        showScreen('login-screen');
    }
});

// Profile Screen
safeOn('profile-back-btn', 'click', () => {
    showScreen('inbox-screen');
});

safeOn('about-back-btn', 'click', () => {
    showScreen('inbox-screen');
});

async function loadProfile() {
    const profileUsercodeEl = safeGetEl('profile-usercode');
    if (profileUsercodeEl) profileUsercodeEl.textContent = currentUser;
    const profileAvatarEl = safeGetEl('profile-avatar');
    if (profileAvatarEl && currentUser) profileAvatarEl.textContent = currentUser.substring(0, 2);
    
    try {
        const res = await fetch(`${API_BASE}/api/friends?usercode=${currentUser}`);
        const friends = await res.json();
        const statFriendsEl = safeGetEl('stat-friends');
        if (statFriendsEl) statFriendsEl.textContent = friends.length;
        
        // Count total messages
        let totalMessages = 0;
        for (const friend of friends) {
            const msgRes = await fetch(`${API_BASE}/api/messages?usercode=${currentUser}&friend_code=${friend.usercode}`);
            const messages = await msgRes.json();
            totalMessages += messages.length;
        }
        const statMessagesEl = safeGetEl('stat-messages');
        if (statMessagesEl) statMessagesEl.textContent = totalMessages;
    } catch (err) {
        console.error('Error loading profile:', err);
    }
}

safeOn('delete-account-btn', 'click', async () => {
    if (confirm('Are you sure you want to delete your account? This cannot be undone!')) {
        if (confirm('Really delete? All your messages and friends will be lost!')) {
            try {
                await fetch(`${API_BASE}/api/account/delete?usercode=${currentUser}`, {
                    method: 'DELETE'
                });
                alert('Account deleted successfully');
                safeStorage.remove(sessionStorage, 'userCode');
                currentUser = null;
                if (ws) ws.close();
                showScreen('login-screen');
            } catch (err) {
                alert('Error deleting account');
            }
        }
    }
});

// Settings Screen
safeOn('settings-back-btn', 'click', () => {
    showScreen('inbox-screen');
});

function loadSettings() {
    // Load saved settings from localStorage
    const notifications = safeStorage.get(localStorage, 'setting-notifications', 'false') === 'true';
    const sound = safeStorage.get(localStorage, 'setting-sound', 'true') !== 'false'; // default true
    const expiry = safeStorage.get(localStorage, 'setting-expiry', '1440') || '1440';
    const theme = safeStorage.get(localStorage, 'setting-theme', 'light') || 'light';
    
    const settingNotificationsEl = safeGetEl('setting-notifications');
    if (settingNotificationsEl) settingNotificationsEl.checked = notifications;
    const settingSoundEl = safeGetEl('setting-sound');
    if (settingSoundEl) settingSoundEl.checked = sound;
    const settingExpiryEl = safeGetEl('setting-expiry');
    if (settingExpiryEl) settingExpiryEl.value = expiry;
    const settingThemeEl = safeGetEl('setting-theme');
    if (settingThemeEl) settingThemeEl.value = theme;
    
    // Request notification permission if enabled
    if (notifications && 'Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission();
    }
}

// Save settings on change
safeOn('setting-notifications', 'change', (e) => {
    safeStorage.set(localStorage, 'setting-notifications', e.target.checked);
    if (e.target.checked && 'Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission();
    }
});

safeOn('setting-sound', 'change', (e) => {
    safeStorage.set(localStorage, 'setting-sound', e.target.checked);
});

safeOn('setting-expiry', 'change', (e) => {
    // Store expiry in minutes
    safeStorage.set(localStorage, 'setting-expiry', e.target.value);
    // Update the chat screen expiry select
    const expiryEl = safeGetEl('expiry-select');
    if (expiryEl) expiryEl.value = e.target.value;
});

safeOn('setting-theme', 'change', (e) => {
    safeStorage.set(localStorage, 'setting-theme', e.target.value);
    applyTheme(e.target.value);
});

function applyTheme(theme) {
    if (theme === 'dark') {
        document.documentElement.style.setProperty('--bg', '#1a1a1a');
        document.documentElement.style.setProperty('--surface', '#2d2d2d');
        document.documentElement.style.setProperty('--text', '#e0e0e0');
        document.documentElement.style.setProperty('--text-light', '#a0a0a0');
        document.documentElement.style.setProperty('--border', '#404040');
    } else if (theme === 'light') {
        document.documentElement.style.setProperty('--bg', '#f5f7fa');
        document.documentElement.style.setProperty('--surface', '#ffffff');
        document.documentElement.style.setProperty('--text', '#2d3748');
        document.documentElement.style.setProperty('--text-light', '#718096');
        document.documentElement.style.setProperty('--border', '#e2e8f0');
    } else if (theme === 'auto') {
        const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        applyTheme(isDark ? 'dark' : 'light');
    }
}

// Admin Screen
safeOn('admin-back-btn', 'click', () => {
    showScreen('inbox-screen');
});

async function loadAdminStats() {
    try {
        const res = await fetch(`${API_BASE}/api/admin/stats?usercode=${currentUser}`);
        if (res.ok) {
            const stats = await res.json();
            const adminTotalUsersEl = safeGetEl('admin-total-users');
            if (adminTotalUsersEl) adminTotalUsersEl.textContent = stats.total_users;
            const adminTotalMessagesEl = safeGetEl('admin-total-messages');
            if (adminTotalMessagesEl) adminTotalMessagesEl.textContent = stats.total_messages;
            const adminActiveTodayEl = safeGetEl('admin-active-today');
            if (adminActiveTodayEl) adminActiveTodayEl.textContent = stats.active_today;
        }
    } catch (err) {
        console.error('Error loading admin stats:', err);
    }
}

// WebSocket Connection
function connectWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${protocol}//${window.location.host}/ws/${currentUser}`);
    
    ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        if (data.type === 'new_message') {
            // Reload friends to update last message
            loadFriends();
            
            // If chatting with sender, reload messages
            if (currentChat === data.sender) {
                loadMessages(data.sender);
            }
            
            // Show notification
            if (currentChat !== data.sender) {
                showNotification(`New message from ${data.sender}`);
            }
        }
    };
    
    ws.onerror = (error) => {
        console.error('WebSocket error:', error);
    };
    
    ws.onclose = () => {
        // Reconnect after 3 seconds
        setTimeout(() => {
            if (currentUser) connectWebSocket();
        }, 3000);
    };
}

function showNotification(message) {
    // Check if notifications are enabled in settings
    const notificationsEnabled = safeStorage.get(localStorage, 'setting-notifications', 'false') === 'true';
    
    if (notificationsEnabled && 'Notification' in window && Notification.permission === 'granted') {
        new Notification('Wesphyr', { body: message });
    }
    
    // Play sound if enabled
    const soundEnabled = safeStorage.get(localStorage, 'setting-sound', 'true') !== 'false';
    if (soundEnabled) {
        const audioContext = new (window.AudioContext || window.webkitAudioContext)();
        const oscillator = audioContext.createOscillator();
        const gainNode = audioContext.createGain();
        oscillator.connect(gainNode);
        gainNode.connect(audioContext.destination);
        oscillator.frequency.value = 600;
        gainNode.gain.value = 0.1;
        oscillator.start();
        setTimeout(() => oscillator.stop(), 150);
    }
}

// Friends Management
async function loadFriends() {
    try {
        const res = await fetch(`${API_BASE}/api/friends?usercode=${currentUser}`);
        const friends = await res.json();
        
        const container = safeGetEl('conversations-container');
        const emptyState = safeGetEl('empty-state');
        
        if (friends.length === 0) {
            if (emptyState) emptyState.style.display = 'flex';
            if (container) container.querySelectorAll('.conversation-card').forEach(c => c.remove());
            return;
        }
        
        if (emptyState) emptyState.style.display = 'none';
        if (container) container.querySelectorAll('.conversation-card').forEach(c => c.remove());
        
        friends.forEach(friend => {
            const card = createConversationCard(friend);
            container.appendChild(card);
        });
        
        feather.replace();
    } catch (err) {
        console.error('Error loading friends:', err);
    }
}

function createConversationCard(friend) {
    const card = document.createElement('div');
    card.className = 'conversation-card';
    card.dataset.usercode = friend.usercode;
    
    const avatar = friend.usercode.substring(0, 2);
    const lastMsg = friend.last_message || 'No messages yet';
    const time = friend.last_message_time ? formatTime(friend.last_message_time) : '';
    const unread = friend.unread_count > 0 ? `<div class="unread-badge">${friend.unread_count}</div>` : '';
    
    card.innerHTML = `
        <div class="conversation-content">
            <div class="conversation-avatar">${avatar}</div>
            <div class="conversation-details">
                <div class="conversation-top">
                    <h3>${friend.usercode}</h3>
                    <span class="time-stamp">${time}</span>
                </div>
                <p class="last-msg">${escapeHtml(lastMsg)}</p>
            </div>
            ${unread}
        </div>
        <div class="delete-action">
            <i data-feather="trash-2"></i>
            <span>Delete</span>
        </div>
    `;
    
    // Click to open chat
    card.querySelector('.conversation-content').addEventListener('click', () => {
        openChat(friend.usercode);
    });
    
    // Delete conversation
    card.querySelector('.delete-action').addEventListener('click', async () => {
        if (confirm(`Delete conversation with ${friend.usercode}?`)) {
            try {
                await fetch(`${API_BASE}/api/conversations/${friend.usercode}?usercode=${currentUser}`, {
                    method: 'DELETE'
                });
                card.remove();
                
                if (document.querySelectorAll('.conversation-card').length === 0) {
                    const emptyStateEl = safeGetEl('empty-state');
                    if (emptyStateEl) emptyStateEl.style.display = 'flex';
                }
            } catch (err) {
                alert('Error deleting conversation');
            }
        }
    });
    
    // Swipe to delete
    initSwipe(card);
    
    return card;
}

function initSwipe(card) {
    let startX = 0, currentX = 0, isDragging = false;
    const content = card.querySelector('.conversation-content');
    
    const handleStart = (e) => {
        startX = e.touches ? e.touches[0].clientX : e.clientX;
        isDragging = true;
    };
    
    const handleMove = (e) => {
        if (!isDragging) return;
        currentX = e.touches ? e.touches[0].clientX : e.clientX;
        const diff = currentX - startX;
        if (diff < 0) {
            content.style.transform = `translateX(${Math.max(diff, -100)}px)`;
        }
    };
    
    const handleEnd = () => {
        if (!isDragging) return;
        isDragging = false;
        const diff = currentX - startX;
        if (diff < -50) {
            content.style.transform = 'translateX(-100px)';
            card.classList.add('swiped');
        } else {
            content.style.transform = '';
            card.classList.remove('swiped');
        }
    };
    
    content.addEventListener('touchstart', handleStart, { passive: true });
    content.addEventListener('touchmove', handleMove, { passive: true });
    content.addEventListener('touchend', handleEnd);
    content.addEventListener('mousedown', handleStart);
    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleEnd);
}

// Search
safeOn('inbox-search', 'input', (e) => {
    const term = e.target.value.toLowerCase();
    document.querySelectorAll('.conversation-card').forEach(card => {
        const usercode = card.dataset.usercode.toLowerCase();
        const msg = card.querySelector('.last-msg').textContent.toLowerCase();
        card.style.display = (usercode.includes(term) || msg.includes(term)) ? 'block' : 'none';
    });
});

// Add Friend Modal
safeOn('add-friend-btn', 'click', () => {
    const modal = safeGetEl('add-friend-modal');
    if (modal) modal.classList.add('active');
});

safeOn('close-modal', 'click', () => {
    const modal = safeGetEl('add-friend-modal');
    if (modal) modal.classList.remove('active');
});

const modalOverlayEl = document.querySelector('.modal-overlay');
if (modalOverlayEl) {
    modalOverlayEl.addEventListener('click', () => {
        const addFriendModalEl = safeGetEl('add-friend-modal');
        if (addFriendModalEl) addFriendModalEl.classList.remove('active');
    });
}

safeOn('add-friend-submit', 'click', async () => {
    const friendUsercodeEl = safeGetEl('friend-usercode');
    const code = friendUsercodeEl ? friendUsercodeEl.value.toUpperCase() : '';
    
    if (code.length !== 6) {
        alert('Please enter a 6-digit code');
        return;
    }
    
    try {
        const res = await fetch(`${API_BASE}/api/friends/add?usercode=${currentUser}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ friend_code: code })
        });
        
        if (!res.ok) {
            const error = await res.json();
            alert(error.detail || 'Failed to add friend');
            return;
        }
        
        const addFriendModalEl = safeGetEl('add-friend-modal');
        if (addFriendModalEl) addFriendModalEl.classList.remove('active');
        if (friendUsercodeEl) friendUsercodeEl.value = '';
        alert(`Added ${code} as friend!`);
        loadFriends();
    } catch (err) {
        alert('Error adding friend: ' + err.message);
    }
});

// Chat Screen
function openChat(usercode) {
    currentChat = usercode;
    const chatUsernameEl = safeGetEl('chat-username');
    if (chatUsernameEl) chatUsernameEl.textContent = usercode;
    const chatAvatarEl = safeGetEl('chat-avatar');
    if (chatAvatarEl) chatAvatarEl.textContent = usercode.substring(0, 2);
    const onlineStatusEl = safeGetEl('online-status');
    if (onlineStatusEl) onlineStatusEl.textContent = 'Online';
    
    // Set default expiry (in minutes) from settings
    const defaultExpiry = safeStorage.get(localStorage, 'setting-expiry', '1440') || '1440';
    const expirySel = safeGetEl('expiry-select');
    if (expirySel) expirySel.value = defaultExpiry;
    
    showScreen('chat-screen');
    loadMessages(usercode);
}

safeOn('back-btn', 'click', () => {
    currentChat = null;
    if (messageRefreshInterval) {
        clearInterval(messageRefreshInterval);
        messageRefreshInterval = null;
    }
    showScreen('inbox-screen');
    loadFriends();
});

safeOn('delete-chat-btn', 'click', async () => {
    if (!currentChat) return;
    
    if (confirm(`Delete conversation with ${currentChat}?`)) {
        try {
            await fetch(`${API_BASE}/api/conversations/${currentChat}?usercode=${currentUser}`, {
                method: 'DELETE'
            });
            currentChat = null;
            showScreen('inbox-screen');
            loadFriends();
        } catch (err) {
            alert('Error deleting conversation');
        }
    }
});

let messageRefreshInterval = null;

async function loadMessages(friendCode) {
    try {
        const res = await fetch(`${API_BASE}/api/messages?usercode=${currentUser}&friend_code=${friendCode}`);
        const messages = await res.json();
        
        const container = safeGetEl('chat-messages');
        container.innerHTML = '<div class="date-divider">Today</div>';
        
        messages.forEach(msg => {
            const isSent = msg.sender_code === currentUser;
            const messageEl = createMessageElement(msg, isSent);
            container.appendChild(messageEl);
        });
        
        container.scrollTop = container.scrollHeight;
        feather.replace();
        
        // Clear existing interval
        if (messageRefreshInterval) {
            clearInterval(messageRefreshInterval);
        }
        
        // Auto-refresh messages every 30 seconds to update expiry timers and remove expired messages
        messageRefreshInterval = setInterval(() => {
            if (currentChat === friendCode) {
                loadMessages(friendCode);
            }
        }, 30000);
    } catch (err) {
        console.error('Error loading messages:', err);
    }
}

function createMessageElement(msg, isSent) {
    const div = document.createElement('div');
    div.className = `message ${isSent ? 'sent' : 'received'}`;
    // Keep expiresAt on element for live countdown updates
    
    const time = formatTime(msg.created_at);
    const avatar = isSent ? '' : `<div class="msg-avatar">${msg.sender_code.substring(0, 2)}</div>`;
    
    // Calculate time until expiry
    const expiresAt = new Date(msg.expires_at);
    const now = new Date();
    const msUntilExpiry = expiresAt - now;
    const minutesUntilExpiry = Math.floor(msUntilExpiry / 60000);
    let expiryText = '';
    if (msUntilExpiry > 0) {
        if (minutesUntilExpiry < 1) {
            const secondsUntilExpiry = Math.floor(msUntilExpiry / 1000);
            expiryText = `<span class="msg-expiry">⏱ ${secondsUntilExpiry}s</span>`;
        } else if (minutesUntilExpiry < 60) {
            expiryText = `<span class="msg-expiry">⏱ ${minutesUntilExpiry}m</span>`;
        } else if (minutesUntilExpiry < 1440) {
            const hoursUntilExpiry = Math.floor(minutesUntilExpiry / 60);
            expiryText = `<span class="msg-expiry">⏱ ${hoursUntilExpiry}h</span>`;
        } else {
            const daysUntilExpiry = Math.floor(minutesUntilExpiry / 1440);
            expiryText = `<span class="msg-expiry">⏱ ${daysUntilExpiry}d</span>`;
        }
    }
    
    div.innerHTML = `
        ${avatar}
        <div class="msg-content">
            <div class="msg-bubble">${escapeHtml(msg.message)}</div>
            <span class="msg-time">${time} ${expiryText}</span>
        </div>
    `;

    // Expires at as data attribute
    if (msg.expires_at) div.dataset.expiresAt = new Date(msg.expires_at).toISOString();
    
    return div;
}

// Live-update expiry timers every second for visible messages
setInterval(() => {
    document.querySelectorAll('.message[data-expires-at]').forEach(el => {
        const expiresAt = new Date(el.dataset.expiresAt);
        const now = new Date();
        const msUntilExpiry = expiresAt - now;
        const expiryEl = el.querySelector('.msg-expiry');
        if (!expiryEl) return;

        if (msUntilExpiry <= 0) {
            // remove the message from DOM
            el.remove();
            return;
        }

        const minutesUntilExpiry = Math.floor(msUntilExpiry / 60000);
        let text = '';
        if (minutesUntilExpiry < 1) {
            const secondsUntilExpiry = Math.floor(msUntilExpiry / 1000);
            text = `${secondsUntilExpiry}s`;
        } else if (minutesUntilExpiry < 60) {
            text = `${minutesUntilExpiry}m`;
        } else if (minutesUntilExpiry < 1440) {
            const hoursUntilExpiry = Math.floor(minutesUntilExpiry / 60);
            text = `${hoursUntilExpiry}h`;
        } else {
            const daysUntilExpiry = Math.floor(minutesUntilExpiry / 1440);
            text = `${daysUntilExpiry}d`;
        }

        expiryEl.innerHTML = '⏱ ' + text;
    });
}, 1000);

// Send Message
safeOn('chat-input', 'keypress', (e) => {
    if (e.key === 'Enter') sendMessage();
});

safeOn('send-message', 'click', sendMessage);

async function sendMessage() {
    const input = safeGetEl('chat-input');
    const text = input.value.trim();
    
    if (!text || !currentChat) return;
    
    const expirySel = safeGetEl('expiry-select');
    const expiryMinutes = expirySel ? parseInt(expirySel.value) : 1440;
    
    // Play sound if enabled
    const soundEnabled = safeStorage.get(localStorage, 'setting-sound', 'true') !== 'false';
    if (soundEnabled) {
        // Simple beep sound using Web Audio API
        const audioContext = new (window.AudioContext || window.webkitAudioContext)();
        const oscillator = audioContext.createOscillator();
        const gainNode = audioContext.createGain();
        oscillator.connect(gainNode);
        gainNode.connect(audioContext.destination);
        oscillator.frequency.value = 800;
        gainNode.gain.value = 0.1;
        oscillator.start();
        setTimeout(() => oscillator.stop(), 100);
    }
    
    try {
        const res = await fetch(`${API_BASE}/api/messages/send?usercode=${currentUser}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                receiver_code: currentChat,
                message: text,
                expiry_minutes: expiryMinutes
            })
        });
        
        if (!res.ok) {
            const error = await res.json();
            alert(error.detail || 'Failed to send message');
            return;
        }
        
        input.value = '';
        loadMessages(currentChat);
    } catch (err) {
        alert('Error sending message: ' + err.message);
    }
}

// Utility Functions
function formatTime(timestamp) {
    const date = new Date(timestamp);
    const now = new Date();
    const diff = now - date;
    
    if (diff < 60000) return 'now';
    if (diff < 3600000) return Math.floor(diff / 60000) + 'm';
    if (diff < 86400000) return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// Request notification permission
if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission();
}

// Footer links on login/register screens
safeOn('footer-about', 'click', () => {
    const modal = safeGetEl('about-modal');
    if (modal) modal.classList.add('active');
});

safeOn('footer-terms', 'click', () => {
    const modal = safeGetEl('terms-modal');
    if (modal) modal.classList.add('active');
});

// Close modals
safeOn('close-about-modal', 'click', () => {
    const modal = safeGetEl('about-modal');
    if (modal) modal.classList.remove('active');
});

safeOn('close-terms-modal', 'click', () => {
    const modal = safeGetEl('terms-modal');
    if (modal) modal.classList.remove('active');
});

// Modal overlay clicks to close
const aboutModalOverlayEl = document.querySelector('#about-modal .modal-overlay');
if (aboutModalOverlayEl) {
    aboutModalOverlayEl.addEventListener('click', () => {
        const modal = safeGetEl('about-modal');
        if (modal) modal.classList.remove('active');
    });
}

const termsModalOverlayEl = document.querySelector('#terms-modal .modal-overlay');
if (termsModalOverlayEl) {
    termsModalOverlayEl.addEventListener('click', () => {
        const modal = safeGetEl('terms-modal');
        if (modal) modal.classList.remove('active');
    });
}
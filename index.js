const express = require('express');
const cors = require('cors');
const axios = require('axios');
const cheerio = require('cheerio');
const cron = require('node-cron');
const { Expo } = require('expo-server-sdk');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || '/data/data.json';

app.use(cors());
app.use(express.json());

// Initialize Expo SDK
const expo = new Expo();

// Database helper functions
function readDB() {
  try {
    if (fs.existsSync(DB_PATH)) {
      return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    }
  } catch (error) {
    console.log('Error reading database:', error.message);
  }
  return { users: [], availableSlots: [], lastCheck: null };
}

function writeDB(data) {
  try {
    const dir = path.dirname(DB_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
  } catch (error) {
    console.log('Error writing database:', error.message);
  }
}

// Request logging middleware
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.url}`);
  next();
});

// Health check
app.get('/', (req, res) => {
  res.json({ 
    status: 'Tennis Court Monitor API is running',
    timestamp: new Date().toISOString()
  });
});

// Register for notifications
app.post('/api/register', (req, res) => {
  const { pushToken, userId } = req.body;
  
  if (!Expo.isExpoPushToken(pushToken)) {
    return res.status(400).json({ error: 'Invalid push token' });
  }

  const db = readDB();
  const existingUser = db.users.find(u => u.pushToken === pushToken);
  
  if (!existingUser) {
    db.users.push({ 
      id: userId || Date.now().toString(),
      pushToken, 
      registered: new Date().toISOString() 
    });
    writeDB(db);
  }

  res.json({ success: true, message: 'Registered for notifications' });
});

// Get current status
app.get('/api/status', (req, res) => {
  const db = readDB();
  res.json({
    registeredUsers: db.users.length,
    availableSlots: db.availableSlots,
    lastCheck: db.lastCheck,
    nextCheck: getNextFridayAfter5PM()
  });
});

// Manual check trigger
app.post('/api/check-courts', async (req, res) => {
  try {
    await checkCourtAvailability();
    res.json({ success: true, message: 'Court check completed' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get next Friday after 5 PM
function getNextFridayAfter5PM() {
  const now = new Date();
  const nextFriday = new Date(now);
  const daysUntilFriday = (5 - now.getDay() + 7) % 7 || 7;
  nextFriday.setDate(now.getDate() + daysUntilFriday);
  nextFriday.setHours(17, 0, 0, 0); // 5 PM
  return nextFriday.toISOString();
}

// Scrape court availability (mock implementation - replace with actual scraping logic)
async function scrapeCourtAvailability() {
  try {
    // Mock implementation - in reality, you'd scrape the SF Parks & Rec website
    // or use their API if available
    
    // Simulate API call to SF Parks & Rec system
    const mockAvailability = [
      {
        court: 'Court 1',
        date: getNextFridayAfter5PM().split('T')[0],
        time: '17:00',
        available: Math.random() > 0.7
      },
      {
        court: 'Court 2', 
        date: getNextFridayAfter5PM().split('T')[0],
        time: '17:30',
        available: Math.random() > 0.8
      },
      {
        court: 'Court 3',
        date: getNextFridayAfter5PM().split('T')[0], 
        time: '18:00',
        available: Math.random() > 0.6
      }
    ];

    return mockAvailability.filter(slot => slot.available);
  } catch (error) {
    console.error('Error scraping court availability:', error);
    return [];
  }
}

// Send push notifications
async function sendNotifications(availableSlots) {
  const db = readDB();
  const messages = [];

  for (const user of db.users) {
    if (Expo.isExpoPushToken(user.pushToken)) {
      messages.push({
        to: user.pushToken,
        sound: 'default',
        title: '🎾 Tennis Courts Available!',
        body: `${availableSlots.length} courts available at Joe DiMaggio for Friday evening`,
        data: { availableSlots }
      });
    }
  }

  if (messages.length === 0) return;

  try {
    const chunks = expo.chunkPushNotifications(messages);
    for (const chunk of chunks) {
      await expo.sendPushNotificationsAsync(chunk);
    }
    console.log(`Sent ${messages.length} notifications`);
  } catch (error) {
    console.error('Error sending notifications:', error);
  }
}

// Main monitoring function
async function checkCourtAvailability() {
  console.log('Checking court availability...');
  
  try {
    const availableSlots = await scrapeCourtAvailability();
    const db = readDB();
    
    // Check if there are new available slots
    const previousSlots = db.availableSlots || [];
    const newSlots = availableSlots.filter(slot => 
      !previousSlots.some(prev => 
        prev.court === slot.court && 
        prev.date === slot.date && 
        prev.time === slot.time
      )
    );

    if (newSlots.length > 0) {
      console.log(`Found ${newSlots.length} new available slots`);
      await sendNotifications(newSlots);
    }

    // Update database
    db.availableSlots = availableSlots;
    db.lastCheck = new Date().toISOString();
    writeDB(db);
    
  } catch (error) {
    console.error('Error checking court availability:', error);
  }
}

// Schedule cron job to run every 15 minutes during weekdays
cron.schedule('*/15 9-18 * * 1-5', checkCourtAvailability);

// Also run a check every hour on weekends
cron.schedule('0 * * * 0,6', checkCourtAvailability);

console.log('Cron jobs scheduled:');
console.log('- Every 15 minutes, 9 AM - 6 PM, Monday-Friday');
console.log('- Every hour on weekends');

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  // Run initial check
  setTimeout(checkCourtAvailability, 5000);
});
/**
 * Notification Logger — Simulated email/SMS system.
 *
 * In production, this would integrate with SendGrid, Twilio, etc.
 * For demo purposes, logs to console and keeps in-memory history.
 */

class NotificationLogger {
  constructor() {
    this.notifications = [];
    this.stats = {
      totalSent: 0,
      emailsSent: 0,
      smsSent: 0,
      byChannel: {},
    };
  }

  log(notification) {
    const entry = {
      id: `notif_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      timestamp: new Date().toISOString(),
      ...notification,
    };

    // In-memory store (keep last 1000)
    this.notifications.push(entry);
    if (this.notifications.length > 1000) {
      this.notifications = this.notifications.slice(-500);
    }

    // Update stats
    this.stats.totalSent++;
    if (notification.type === 'EMAIL') this.stats.emailsSent++;
    if (notification.type === 'SMS') this.stats.smsSent++;
    this.stats.byChannel[notification.channel] = (this.stats.byChannel[notification.channel] || 0) + 1;

    // Console output (simulated sending)
    const divider = '─'.repeat(60);
    console.log(`\n${divider}`);
    console.log(`📧 NOTIFICATION [${notification.type}]`);
    console.log(`   To: ${notification.to}`);
    if (notification.subject) {
      console.log(`   Subject: ${notification.subject}`);
    }
    console.log(`   Channel: ${notification.channel}`);
    console.log(`${divider}`);
    console.log(notification.body);
    console.log(`${divider}\n`);
  }

  getRecent(limit = 50) {
    return this.notifications.slice(-limit).reverse();
  }

  getStats() {
    return { ...this.stats };
  }
}

module.exports = { NotificationLogger };

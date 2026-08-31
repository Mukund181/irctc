/**
 * Event Publisher — Redis Pub/Sub
 *
 * Publishes domain events to Redis channels.
 * Subscribers (payment-service, notification-service) listen on these channels.
 *
 * Channels:
 *   booking.created  → triggers payment processing
 *   booking.confirmed → triggers confirmation notification
 *   booking.failed    → triggers failure notification
 *   booking.cancelled → triggers cancellation notification
 */
const { redis } = require('../redis');

const CHANNELS = {
  BOOKING_CREATED: 'booking.created',
  BOOKING_CONFIRMED: 'booking.confirmed',
  BOOKING_FAILED: 'booking.failed',
  BOOKING_CANCELLED: 'booking.cancelled',
};

/**
 * Publish an event to a Redis channel.
 */
async function publishEvent(channel, data) {
  const event = {
    eventId: `evt_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    channel,
    timestamp: new Date().toISOString(),
    data,
  };

  await redis.publish(channel, JSON.stringify(event));
  console.log(`[EVENT PUB] Published to ${channel}: booking=${data.bookingId || data.pnr}`);
}

/**
 * Publish booking.created event → triggers payment.
 */
async function publishBookingCreated(booking) {
  await publishEvent(CHANNELS.BOOKING_CREATED, {
    bookingId: booking.id,
    pnr: booking.pnr,
    userId: booking.user_id,
    trainNumber: booking.train_number,
    classType: booking.class_type,
    journeyDate: booking.journey_date,
    totalFare: booking.total_fare,
    numPassengers: booking.num_passengers,
  });
}

/**
 * Publish booking.confirmed event → triggers notification.
 */
async function publishBookingConfirmed(booking) {
  await publishEvent(CHANNELS.BOOKING_CONFIRMED, {
    bookingId: booking.id,
    pnr: booking.pnr,
    userId: booking.user_id,
    trainNumber: booking.train_number,
    trainName: booking.train_name,
    classType: booking.class_type,
    journeyDate: booking.journey_date,
    fromStation: booking.from_station,
    toStation: booking.to_station,
    totalFare: booking.total_fare,
    status: 'CONFIRMED',
  });
}

/**
 * Publish booking.failed event → triggers notification + seat rollback.
 */
async function publishBookingFailed(booking, reason) {
  await publishEvent(CHANNELS.BOOKING_FAILED, {
    bookingId: booking.id,
    pnr: booking.pnr,
    userId: booking.user_id,
    reason: reason || 'Payment failed',
    status: 'FAILED',
  });
}

module.exports = {
  CHANNELS,
  publishEvent,
  publishBookingCreated,
  publishBookingConfirmed,
  publishBookingFailed,
};

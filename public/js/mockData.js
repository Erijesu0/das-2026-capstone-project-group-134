// Fake data, shaped like the real API (see docs/api-examples.md).
// Only api.js may import this file. Pages never do.
// Prices are whole cents (kobo): 250000 is ₦2,500.
// Dates are worked out from today, so the sample events are always upcoming.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// startsInDays(7, 20) -> 8:00 PM UTC, seven days from now
function startsInDays(days, hourUtc) {
  const day = new Date(Date.now() + days * DAY);
  day.setUTCHours(hourUtc, 0, 0, 0);
  return day.toISOString();
}

function tier(id, name, priceCents, capacity, sold) {
  return { id, name, priceCents, capacity, sold, seatsLeft: capacity - sold };
}

export const mockEvents = [
  {
    id: 'evt-afrobeats-night',
    title: 'Lagos Afrobeats Night',
    city: 'Lagos',
    venue: 'The Glasshouse',
    startsAt: startsInDays(7, 19),
    status: 'published',
    tiers: [
      tier('tier-afro-early', 'Early Bird', 500000, 60, 48),
      tier('tier-afro-regular', 'Regular', 800000, 200, 162),
      tier('tier-afro-vip', 'VIP Table', 2500000, 20, 20),
    ],
  },
  {
    id: 'evt-rooftop-jazz',
    title: 'Rooftop Jazz and Suya',
    city: 'Lagos',
    venue: 'Skyline Terrace',
    startsAt: startsInDays(6, 18),
    status: 'published',
    tiers: [tier('tier-jazz-regular', 'Regular', 800000, 80, 71)],
  },
  {
    id: 'evt-comedy-cellar',
    title: 'The Comedy Cellar',
    city: 'Lagos',
    venue: 'Cellar Hall',
    startsAt: startsInDays(14, 18),
    status: 'published',
    tiers: [
      tier('tier-comedy-regular', 'Regular', 350000, 150, 30),
      tier('tier-comedy-front', 'Front row', 1000000, 10, 10),
    ],
  },
  {
    id: 'evt-countdown-gala',
    title: 'New Year Countdown Gala',
    city: 'Lagos',
    venue: 'Marina Pavilion',
    startsAt: startsInDays(19, 21),
    status: 'published',
    tiers: [tier('tier-gala-vip', 'VIP', 2500000, 100, 100)],
  },
  {
    id: 'evt-builders-mixer',
    title: 'Founders and Builders Mixer',
    city: 'Abuja',
    venue: 'Hub 9',
    startsAt: startsInDays(3, 9),
    status: 'published',
    tiers: [tier('tier-mixer-free', 'Free entry', 0, 100, 20)],
  },
  {
    id: 'evt-highlife-brunch',
    title: 'Highlife Brunch Sessions',
    city: 'Ibadan',
    venue: 'Palm Court',
    startsAt: startsInDays(21, 10),
    status: 'published',
    tiers: [tier('tier-brunch-table', 'Brunch seat', 650000, 30, 5)],
  },
];

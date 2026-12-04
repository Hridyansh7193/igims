export const NIGHTS = [
  {
    key: 'opening',
    tag: 'Opening Night',
    date: 'December 18, 2026',
    title: 'The Gates Open',
    text: 'The fest begins the way every good story should — loud. A Bollywood singer takes the stage, and a DJ keeps the crowd going.',
    lineup: ['Bollywood Singer', 'DJ'],
  },
  {
    key: 'star',
    tag: 'Star Night',
    date: 'December 19, 2026',
    title: 'The Marquee Evening',
    text: 'The biggest evening of the fest, split into two signature acts: live Bollywood music first, followed by the grand Fashion Show.',
    lineup: ['Part 1 · Bollywood Singer', 'Part 2 · Fashion Show'],
  },
  {
    key: 'pro',
    tag: 'Pro Night',
    date: 'December 20, 2026',
    title: 'The Final Stretch',
    text: 'One last Bollywood singer performance and a DJ-led close, before Cerebrexia becomes next year\'s memory.',
    lineup: ['Bollywood Singer', 'DJ'],
  },
];

export const DAY_LINEUP = [
  {
    no: '01',
    tag: 'Day 1',
    name: 'Bollywood Singer + DJ',
    role: 'December 18, 2026',
    text: 'The fest opens with a Bollywood singer live on stage, followed by a DJ set that keeps the crowd moving long into the night.',
    img: 'pronite',
    video: '/pronite-day1.mp4',
    poster: '/pronite-day1-poster.webp',
  },
  {
    no: '02',
    tag: 'Day 2',
    name: 'Bollywood Singer & Fashion Show',
    role: 'December 19, 2026',
    text: 'The marquee evening of Cerebrexia is divided into two back-to-back stage showcases:',
    img: 'dance',
    subparts: [
      {
        part: 'Part 1',
        title: 'Bollywood Singer',
        subtitle: 'Live Concert Performance',
        text: 'A headline Bollywood singer takes the main stage with chart-topping hits and full live concert energy.',
      },
      {
        part: 'Part 2',
        title: 'Fashion Show',
        subtitle: 'Runway & Couture Showcase',
        text: 'The campus runway lights up with themed designer walks, choreography, and bold editorial fashion.',
      },
    ],
  },
  {
    no: '03',
    tag: 'Day 3',
    name: 'Bollywood Singer + DJ',
    role: 'December 20, 2026',
    text: 'The final night closes the fest with one more Bollywood singer performance and a DJ-led finale.',
    img: 'bands',
    video: '/pronite-day3.mp4',
    poster: '/pronite-day3-poster.webp',
  },
];

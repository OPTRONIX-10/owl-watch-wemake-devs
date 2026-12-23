/** Inline drawings: one owl in a night-watch cap, a villain for each incident panel and the night over the shop. */
export type Pose = 'watching' | 'alarm' | 'proud' | 'sorry' | 'crash' | 'asking';

const INK = '#161320';

const EYES: Record<Pose, string> = {
  watching: '<circle cx="46" cy="58" r="6"/><circle cx="78" cy="58" r="6"/>',
  alarm: '<circle cx="44" cy="56" r="9"/><circle cx="76" cy="56" r="9"/>',
  proud: '<path d="M36 60q8-12 16 0M68 60q8-12 16 0" fill="none" stroke="#161320" stroke-width="4"/>',
  sorry: '<circle cx="46" cy="63" r="5"/><circle cx="74" cy="63" r="5"/><path d="M34 46l20 6M86 46l-20 6" stroke="#161320" stroke-width="4"/>',
  crash: '<path d="M38 50l14 14M52 50L38 64M68 50l14 14M82 50L68 64" stroke="#161320" stroke-width="4"/>',
  asking: '<circle cx="48" cy="55" r="7"/><circle cx="80" cy="55" r="5"/>',
};

const WINGS: Record<Pose, string> = {
  watching: 'M24 70q-14 24 4 44M96 70q14 24-4 44',
  alarm: 'M24 76Q2 60 6 36M96 76q22-16 18-40',
  proud: 'M24 74q-20 20 14 28M96 70q14 24-4 44',
  sorry: 'M24 74q4 34 30 32M96 74q-4 34-30 32',
  crash: 'M24 84Q0 92 4 114M96 70q24-4 20-30',
  asking: 'M24 70q-14 24 4 44M96 76q26-4 18-32',
};

function svg(label: string, viewBox: string, body: string, className: string): string {
  return `<svg class="${className}" viewBox="${viewBox}" role="img" aria-label="${label}">${body}</svg>`;
}

const OWL_ALT: Record<Pose, string> = {
  watching: 'The night-watch owl, wide awake and watching',
  alarm: 'The night-watch owl flapping its wings in alarm',
  proud: 'The night-watch owl, eyes closed in a smile',
  sorry: 'The night-watch owl looking sorry',
  crash: 'The night-watch owl knocked flat, with crosses for eyes',
  asking: 'The night-watch owl raising a wing to ask you something',
};

function owlBody(pose: Pose): string {
  return [
    `<ellipse cx="60" cy="84" rx="40" ry="46" fill="#8a5a36" stroke="${INK}" stroke-width="4"/>`,
    '<ellipse cx="60" cy="98" rx="24" ry="28" fill="#f6e8c8"/>',
    `<path d="${WINGS[pose]}" fill="none" stroke="#5d3a22" stroke-width="11" stroke-linecap="round"/>`,
    `<circle cx="45" cy="58" r="17" fill="#fff8e6" stroke="${INK}" stroke-width="3"/>`,
    `<circle cx="75" cy="58" r="17" fill="#fff8e6" stroke="${INK}" stroke-width="3"/>`,
    `<g fill="${INK}">${EYES[pose]}</g>`,
    `<path d="M53 71h14l-7 13z" fill="#f4bc1c" stroke="${INK}" stroke-width="3"/>`,
    `<path d="M26 42Q48 -2 96 14q14 6 12 22L96 30l-2 14q-34-12-68-2z" fill="#1d2b5c" stroke="${INK}" stroke-width="4"/>`,
    '<path d="M26 42q34-10 68 2" fill="none" stroke="#fff8e6" stroke-width="7"/>',
    `<circle cx="108" cy="38" r="7" fill="#f4bc1c" stroke="${INK}" stroke-width="3"/>`,
    `<path d="M44 130v8M76 130v8" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>`,
  ].join('');
}

const STARTLE = `<path d="M3 14l15 11M1 40l17 3M22 2l6 13" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>`;

export function owl(pose: Pose, startled = false): string {
  const body = `${owlBody(pose)}${startled ? STARTLE : ''}`;
  return svg(OWL_ALT[pose], '0 0 120 142', body, startled ? 'owl reacting' : 'owl');
}

const face = (y: number) =>
  `<circle cx="46" cy="${y}" r="9" fill="#fff8e6"/><circle cx="74" cy="${y}" r="9" fill="#fff8e6"/>` +
  `<g fill="${INK}"><circle cx="48" cy="${y + 2}" r="4"/><circle cx="72" cy="${y + 2}" r="4"/></g>` +
  `<path d="M34 ${y - 15}l20 8M86 ${y - 15}l-20 8M42 ${y + 24}l6-7 6 7 6-7 6 7 6-7 6 7" fill="none" stroke="${INK}" stroke-width="4"/>`;

const VILLAINS = [
  { fill: '#c8321e', shape: 'M60 8l12 24 30-12-8 32 24 18-28 10 6 34-30-18-22 22-6-30-30-4 22-22L6 36l32 2z', alt: 'a spiky red monster' },
  { fill: '#6f4aa8', shape: 'M20 116V56a40 44 0 0 1 80 0v60l-14-12-13 12-13-12-13 12-13-12z', alt: 'a purple phantom' },
  { fill: '#2f8a57', shape: 'M14 100Q0 50 34 36L22 8l28 22h20L98 8 86 36q34 14 20 64-46 36-92 0z', alt: 'a green horned goblin' },
  { fill: '#2b6c99', shape: 'M30 24h60l20 30-10 14 14 40-30-10-24 22-24-22-30 10 14-40-10-14z', alt: 'a blue many-cornered brute' },
];

/** A point around the middle of the villain's drawing. */
function around(radius: number, turn: number): string {
  const angle = turn * 2 * Math.PI;
  return `${(60 + radius * Math.cos(angle)).toFixed(1)} ${(64 + radius * Math.sin(angle)).toFixed(1)}`;
}

const SPIKES = Array.from({ length: 28 }, (_, i) => around(i % 2 ? 66 : 92, i / 28)).join('L');

/** Rings of dots that grow towards the edge, like cheap print. */
const DOTS = [44, 55, 66]
  .flatMap((radius, ring) =>
    Array.from({ length: 20 + ring * 6 }, (_, i) => {
      const [cx, cy] = around(radius, i / (20 + ring * 6)).split(' ');
      return `<circle cx="${cx}" cy="${cy}" r="${1.6 + ring * 0.8}"/>`;
    }),
  )
  .join('');

const BURST = `<path d="M${SPIKES}z" fill="#f4bc1c" stroke="${INK}" stroke-width="3"/><g fill="#e2622a">${DOTS}</g>`;

const DISGUISE = [
  `<path d="M38 40l4-30q18-8 36 0l4 30z" fill="#4a4038" stroke="${INK}" stroke-width="4"/>`,
  '<path d="M41 30h38" stroke="#fbf2dc" stroke-width="7"/>',
  `<ellipse cx="60" cy="41" rx="40" ry="6" fill="#4a4038" stroke="${INK}" stroke-width="4"/>`,
  `<path d="M60 74q-14-10-22 2-6 6-14-2 4 18 20 15 10-2 16-9 6 7 16 9 16 3 20-15-8 8-14 2-8-12-22-2z" fill="${INK}" stroke="#fff8e6" stroke-width="2"/>`,
].join('');

export function villain(look: number, disguised = false): string {
  const { fill, shape, alt } = VILLAINS[look % VILLAINS.length]!;
  const figure = `<path d="${shape}" fill="${fill}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>${face(62)}`;
  const costume = disguised ? `<g class="disguise">${DISGUISE}</g>` : '';
  const worn = disguised ? ', again, in a hat and a false moustache' : '';
  return svg(`The bug, drawn as ${alt}${worn}`, '-34 -30 188 188', `${BURST}${figure}${costume}`, 'villain');
}

const star = ([x, y, r]: number[]) =>
  `<path d="M${x} ${y! - r!}q0 ${r} ${r} ${r}q-${r} 0-${r} ${r}q0-${r}-${r}-${r}q${r} 0 ${r}-${r}z"/>`;

const STARS = [[24, 30, 9], [62, 70, 5], [96, 22, 6], [236, 26, 7], [306, 92, 8], [28, 108, 6], [214, 66, 4], [318, 24, 5]]
  .map(star)
  .join('');

/** The night over the shop, with the owl on the ridge of the roof. */
export function nightSky(): string {
  const body = [
    '<rect width="340" height="220" rx="10" fill="#1d2b5c"/>',
    `<g fill="#fbf2dc">${STARS}</g>`,
    '<path d="M282 22a32 32 0 1 0 30 46a26 26 0 0 1-30-46z" fill="#f4bc1c"/>',
    `<path d="M62 180h216v40H62z" fill="#fbf2dc" stroke="${INK}" stroke-width="4"/>`,
    `<path d="M30 184L118 134h104l88 50z" fill="#b8281a" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>`,
    `<path d="M84 192h40v28H84zM216 192h40v28h-40z" fill="#f4bc1c" stroke="${INK}" stroke-width="3"/>`,
    `<path d="M152 188h36v32h-36z" fill="#8a5a36" stroke="${INK}" stroke-width="3"/>`,
    `<g transform="translate(116 38) scale(.9)">${owlBody('watching')}</g>`,
  ].join('');
  return svg('A night sky with a moon and stars, and the night-watch owl sitting on the shop roof', '0 0 340 220', body, 'sky');
}

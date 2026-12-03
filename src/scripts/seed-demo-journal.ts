/**
 * Demo Journal content for the storefront /journal pages: 4 topics, 5 authors and 12 published posts with
 * Unsplash placeholder photos (cover + one inline photo each), internal links (category, product, post, page)
 * and external links. The image brief for replacing the placeholders is in JOURNAL-IMAGES.md (repo root).
 *
 *   npm run db:seed-journal              # create or refresh the demo posts (safe to re-run)
 *   npm run db:seed-journal -- --remove  # delete the demo posts, authors and topics
 *
 * Saved through JournalService, so headings, reading time and the link index are computed like admin saves.
 * Re-running replaces the demo posts, so edits made to them in the admin (e.g. new photos) are lost.
 * Photos are free Unsplash images (Unsplash License), hot-linked from images.unsplash.com.
 */
import 'dotenv/config';
import {PrismaPg} from '@prisma/adapter-pg';
import {PrismaClient} from '../generated/prisma/client.js';
import {JournalService} from '../modules/journal/journal.service.js';
import type {PrismaService} from '../prisma/prisma.service.js';

const unsplash = (id: string, w = 1600) =>
  `https://images.unsplash.com/photo-${id}?w=${w}&q=80&auto=format&fit=crop`;

/* ───────────── Topics and authors ───────────── */
const CATEGORIES = [
  {
    slug: 'weave-guides',
    name: 'Weave guides',
    description:
      'How Bengal’s great sarees are woven, and how to recognise the real thing.',
  },
  {
    slug: 'saree-care',
    name: 'Saree care',
    description: 'Keep silk, cotton and zari looking new for decades.',
  },
  {
    slug: 'behind-the-loom',
    name: 'Behind the loom',
    description: 'The places, people and history behind every Bengal weave.',
  },
  {
    slug: 'styling',
    name: 'Styling',
    description:
      'Draping, pairing and choosing the right saree for every occasion.',
  },
];

const AUTHORS = [
  {
    slug: 'ananya-sen',
    name: 'Ananya Sen',
    role: 'Textile writer',
    bio: 'Ananya has spent a decade visiting weaving clusters across Bengal, writing about the craft and the families who keep it alive.',
    avatarUrl: unsplash('1494790108377-be9c29b29330', 400),
  },
  {
    slug: 'debashish-pal',
    name: 'Debashish Pal',
    role: 'Handloom researcher',
    bio: 'Debashish documents the history of Bengal’s handloom centres, from Shantipur’s cotton to Murshidabad’s silk, and works with weaver cooperatives on fair pricing.',
    avatarUrl: unsplash('1507003211169-0a1dd7228f2d', 400),
  },
  {
    slug: 'arindam-roy',
    name: 'Arindam Roy',
    role: 'Photographer & writer',
    bio: 'Arindam photographs craftspeople in rural Bengal. His work focuses on the hands, homes and stories behind traditional textiles.',
    avatarUrl: unsplash('1500648767791-00dcc994a43e', 400),
  },
  {
    slug: 'rituparna-das',
    name: 'Rituparna Das',
    role: 'Styling editor',
    bio: 'Rituparna styles sarees for festivals, shoots and everyday wear, and believes a well-draped saree is the most versatile garment in any wardrobe.',
    avatarUrl: unsplash('1438761681033-6461ffad8d80', 400),
  },
  {
    slug: 'moumita-basu',
    name: 'Moumita Basu',
    role: 'Bridal stylist',
    bio: 'Moumita has dressed more than three hundred Bengali brides and helps families choose wedding sarees that will be worn, and loved, for generations.',
    avatarUrl: unsplash('1544005313-94ddf0286df2', 400),
  },
];

/* ───────────── Tiptap document helpers ───────────── */
type Mark = {type: string; attrs?: Record<string, unknown>};
type Node = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: Node[];
  text?: string;
  marks?: Mark[];
};
type Inline = Node | string;
const t = (text: string, marks?: Mark[]): Node => ({
  type: 'text',
  text,
  ...(marks && {marks}),
});
const b = (text: string) => t(text, [{type: 'bold'}]);
const p = (...c: Inline[]): Node => ({
  type: 'paragraph',
  content: c.map(x => (typeof x === 'string' ? t(x) : x)),
});
const h = (level: 2 | 3, text: string): Node => ({
  type: 'heading',
  attrs: {level},
  content: [t(text)],
});
const ul = (...items: Inline[][]): Node => ({
  type: 'bulletList',
  content: items.map(i => ({type: 'listItem', content: [p(...i)]})),
});
const ol = (...items: Inline[][]): Node => ({
  type: 'orderedList',
  content: items.map(i => ({type: 'listItem', content: [p(...i)]})),
});
const quote = (text: string): Node => ({
  type: 'blockquote',
  content: [p(text)],
});
const img = (id: string, alt: string, caption?: string): Node => ({
  type: 'image',
  attrs: {
    src: unsplash(id),
    alt,
    title: caption ?? null,
    width: 1600,
    height: 1067,
  },
});
const doc = (...content: Node[]) => ({type: 'doc', content});
const link = (text: string, attrs: Record<string, unknown>) =>
  t(text, [{type: 'link', attrs}]);
/** External link, opens in a new tab. */
const out = (text: string, href: string) =>
  link(text, {
    href,
    target: '_blank',
    rel: 'noopener noreferrer',
    internalType: null,
    internalId: null,
  });
/** A page on the site (e.g. /about/craftsmanship). */
const page = (text: string, href: string) =>
  link(text, {
    href,
    target: null,
    rel: null,
    internalType: 'PAGE',
    internalId: null,
  });

/** Links to shop items and earlier posts; filled from the database while seeding. */
type Linker = {
  cat: (text: string, slug: string) => Node;
  prod: (text: string, catSlug: string, i?: number) => Node;
  /** Name of the i-th published product in a category (for link text). */
  prodName: (catSlug: string, i?: number, fallback?: string) => string;
  post: (text: string, slug: string) => Node;
};

type PostSeed = {
  slug: string;
  daysAgo: number;
  title: string;
  excerpt: string;
  cover: string;
  coverAlt: string;
  seoTitle: string;
  seoDescription: string;
  focusKeyword: string;
  category: string;
  author: string;
  tags: string[];
  /** Shop categories whose products appear in "Shop this story" (up to 4 total). */
  shop: string[];
  featured?: boolean;
  body: (l: Linker) => Node[];
};

/* ───────────── Posts, oldest first (a post links only to posts above it) ───────────── */
const POSTS: PostSeed[] = [
  {
    slug: 'tant-everyday-cotton-sarees',
    daysAgo: 78,
    title: 'Tant sarees for everyday: why Bengal’s cotton still wins summer',
    excerpt:
      'Light, crisp and made for humid days: what makes a tant saree, where it comes from, and how to choose a good one.',
    cover: '1610189012906-4c0aa9b9781e',
    coverAlt: 'A blue and yellow cotton tant saree with a woven border',
    seoTitle: 'Tant Saree Guide: Bengal’s Everyday Cotton Saree',
    seoDescription:
      'What is a tant saree? Learn where Bengal’s crisp cotton tant comes from, how it is woven, and how to pick a good one for daily wear.',
    focusKeyword: 'tant saree',
    category: 'weave-guides',
    author: 'debashish-pal',
    tags: ['Tant', 'Cotton', 'Everyday'],
    shop: ['tant', 'handloom'],
    body: l => [
      p(
        'Walk through any Kolkata neighbourhood on a weekday morning and you will see it: the ',
        l.cat('tant saree', 'tant'),
        '. Crisp, light and cool, it is the saree Bengali women have worn to school, office and market for generations.',
      ),
      h(2, 'What makes a saree “tant”'),
      p(
        'Tant simply means “loom” in Bengali. A ',
        out('tant saree', 'https://en.wikipedia.org/wiki/Tant_saree'),
        ' is woven from fine cotton yarn on a throw-shuttle or jacquard handloom, then starched so the fabric stands slightly away from the body. That air gap is the secret to its comfort in humid weather.',
      ),
      ul(
        [b('Thin, breathable cotton'), ' that dries in an hour.'],
        [
          b('A stiff, crisp finish'),
          ' from rice starch, which softens with each wash.',
        ],
        [
          b('Woven borders'),
          ' (paar) and pallus, often in contrasting colours.',
        ],
      ),
      img(
        '1610030469245-ab65c4583802',
        'A folded teal cotton saree showing its woven border',
        'The woven border, or paar, is where a tant shows its quality.',
      ),
      h(2, 'Where tant is woven'),
      p(
        'The best-known tant centres are in Nadia and Hooghly districts: ',
        out('Shantipur', 'https://en.wikipedia.org/wiki/Shantipur'),
        ', Phulia and Dhaniakhali. Each has its own character. Shantipur is known for very fine counts, Phulia for bright colours and jacquard motifs, and Dhaniakhali for its sturdy, slightly heavier weave.',
      ),
      h(2, 'How to choose a good one'),
      ol(
        [
          b('Hold it to the light.'),
          ' An even weave with no thin patches means steady handwork.',
        ],
        [
          b('Check the border.'),
          ' On a handloom, the border motif is woven in, not printed on.',
        ],
        [
          b('Expect a little irregularity.'),
          ' Tiny variations are a sign of a human weaver, not a fault.',
        ],
      ),
      p(
        'Looking for a starting point? ',
        l.prod(l.prodName('tant', 0, 'Our tant collection'), 'tant', 0),
        ' is a dependable everyday saree that only gets softer with time.',
      ),
    ],
  },
  {
    slug: 'real-baluchori-vs-powerloom',
    daysAgo: 70,
    title: 'How to tell a real Baluchori from a power-loom copy',
    excerpt:
      'Five things to check, from the back of the pallu to the price tag, before you buy a Baluchori silk saree.',
    cover: '1769500804057-ca1391bf4617',
    coverAlt: 'A red and gold Baluchori silk saree with a woven pallu',
    seoTitle: 'Real Baluchori vs Power-loom: 5 Checks Before You Buy',
    seoDescription:
      'Learn to spot a genuine handwoven Baluchori silk saree: the pallu story, the reverse side, the weight, the GI tag and a fair price.',
    focusKeyword: 'real baluchori saree',
    category: 'weave-guides',
    author: 'ananya-sen',
    tags: ['Baluchori', 'Silk', 'Buying guide'],
    shop: ['baluchori'],
    featured: true,
    body: l => [
      p(
        'A ',
        l.cat('Baluchori saree', 'baluchori'),
        ' tells a story in silk: scenes from the Mahabharata, courtly life or temple panels woven into the pallu, thread by thread. That story is exactly what power-loom copies try to fake. Here is how to tell the difference.',
      ),
      h(2, '1. Read the pallu like a picture book'),
      p(
        'On a handwoven Baluchori the pallu is made of small, framed panels, each with figures that have faces, hands and clothing details. Copies simplify the figures into flat silhouettes and repeat a single motif.',
      ),
      img(
        '1769500801406-d5abac0429c3',
        'Close-up of a maroon and gold woven pallu with figure motifs',
        'Framed figure panels on a handwoven pallu.',
      ),
      h(2, '2. Turn it over'),
      p(
        'Look at the reverse. A handloom shows floating threads and tiny irregularities where the weaver changed colours by hand. A power-loom back is perfectly uniform, often with a printed or glued look.',
      ),
      h(2, '3. Feel the weight and the fall'),
      p(
        'Pure mulberry silk Baluchori is light yet dense, and drapes softly. Very stiff or very slippery fabric usually means synthetic yarn or a polyester blend.',
      ),
      h(2, '4. Ask about the GI tag'),
      p(
        'Baluchori has a ',
        out(
          'Geographical Indication (GI) tag',
          'https://en.wikipedia.org/wiki/Baluchari_Sari',
        ),
        ', tied to weavers in Bishnupur, West Bengal. Ask the seller where and by whom it was woven.',
      ),
      h(2, '5. Be wary of a too-good price'),
      p(
        'A Baluchori takes a weaver one to three weeks. If a “pure silk” one costs less than a good dinner for four, it is not handwoven.',
      ),
      quote('Every Baluchori pallu is a page of a book. Read it slowly.'),
      h(3, 'Our pick to start with'),
      p(
        'If you are buying your first, ',
        l.prod(l.prodName('baluchori', 0, 'this saree'), 'baluchori', 0),
        ' is a classic red-and-gold piece with a full figure pallu.',
      ),
    ],
  },
  {
    slug: 'silk-saree-care-guide',
    daysAgo: 62,
    title: 'Caring for silk sarees: storage, washing and the muslin rule',
    excerpt:
      'Simple habits that keep silk and zari bright for decades — and the three mistakes that ruin them fastest.',
    cover: '1610189026297-df356264479c',
    coverAlt: 'Folded silk sarees in soft colours stacked on a shelf',
    seoTitle: 'Silk Saree Care: How to Store, Wash & Protect Zari',
    seoDescription:
      'How to store and clean silk sarees at home: muslin wrapping, refolding, dry cleaning, removing stains and keeping zari from tarnishing.',
    focusKeyword: 'silk saree care',
    category: 'saree-care',
    author: 'ananya-sen',
    tags: ['Silk', 'Care'],
    shop: ['murshidabad-silk', 'baluchori'],
    body: l => [
      p(
        'A good silk saree can outlive the person who bought it — if it is stored well. Most damage happens in the cupboard, not at the party.',
      ),
      h(2, 'Storage'),
      ul(
        [
          b('Wrap it in muslin'),
          ' or soft cotton, never plastic. Silk needs to breathe.',
        ],
        [
          b('Refold every three months'),
          ' along different lines, so the creases never set and crack.',
        ],
        [
          b('Keep zari away from metal'),
          ' hangers and naphthalene; both tarnish the gold thread.',
        ],
      ),
      img(
        '1678705730064-a7ecbab4b3fb',
        'A white and red saree folded neatly on a wooden surface',
        'Muslin-wrapped and refolded: the two habits that matter most.',
      ),
      h(2, 'Washing'),
      p(
        'Dry clean the first few times. After that, a gentle hand wash in cold water with a mild shampoo is fine for most silks. Never wring, and dry in the shade.',
      ),
      h(3, 'Stains'),
      p(
        'Blot, never rub. For oil, sprinkle talc and leave it overnight before brushing off.',
      ),
      h(2, 'Know what you own'),
      p(
        'Handwoven silks need gentler care than power-loom ones. Not sure which you have? Our guide on ',
        l.post(
          'telling a real Baluchori from a copy',
          'real-baluchori-vs-powerloom',
        ),
        ' covers what to look for. For deeper reading, see the ',
        out('Central Silk Board', 'https://csb.gov.in/'),
        ' notes on silk types.',
      ),
    ],
  },
  {
    slug: 'murshidabad-silk-history',
    daysAgo: 55,
    title: 'Murshidabad silk: a short history of Bengal’s royal fabric',
    excerpt:
      'From the Nawabs’ court to the Durga Puja pandal, the story of the soft mulberry silk that made Murshidabad famous.',
    cover: '1619516388835-2b60acc4049e',
    coverAlt:
      'A white silk saree with a deep red border draped over a wooden chair',
    seoTitle: 'Murshidabad Silk Saree: History, Garad & Korial Explained',
    seoDescription:
      'The history of Murshidabad silk, from Nawabi patronage to today’s garad and korial sarees, and how to recognise genuine Murshidabad silk.',
    focusKeyword: 'murshidabad silk saree',
    category: 'behind-the-loom',
    author: 'debashish-pal',
    tags: ['Murshidabad', 'Silk', 'Heritage'],
    shop: ['murshidabad-silk'],
    body: l => [
      p(
        'In the eighteenth century, ',
        out('Murshidabad', 'https://en.wikipedia.org/wiki/Murshidabad'),
        ' was the capital of Bengal and one of the richest cities in the world. Its silk was traded from Europe to Southeast Asia, and the Nawabs’ patronage turned local weaving into an art.',
      ),
      h(2, 'Mulberry silk, raised on the river banks'),
      p(
        'The district’s mulberry fields along the Bhagirathi fed silkworms whose thread is fine, even and naturally lustrous. Murshidabad silk is lighter and softer than many South Indian silks, which is why it drapes so close to the body.',
      ),
      img(
        '1600312914724-0c318dd0eb29',
        'Close-up of soft red silk fabric catching the light',
        'Murshidabad’s mulberry silk has a soft, natural sheen.',
      ),
      h(2, 'Garad and korial: the Puja sarees'),
      p(
        'Two styles are worn by nearly every Bengali family at least once a year. ',
        b('Garad'),
        ' is undyed silk, off-white with a red border, worn for pujas because it is considered pure. ',
        b('Korial'),
        ' is its richer cousin, with a wider red border and a heavier pallu.',
      ),
      quote(
        'A garad saree is never fully white. It is the colour of raw silk, the colour of a fresh start.',
      ),
      h(2, 'How to recognise it'),
      ul(
        [b('Feel:'), ' soft and light, never stiff or plasticky.'],
        [b('Shine:'), ' a gentle, uneven sheen, not a mirror gloss.'],
        [
          b('Burn test (on a loose thread):'),
          ' real silk smells like burnt hair and turns to ash.',
        ],
      ),
      p(
        'Browse our ',
        l.cat('Murshidabad silk sarees', 'murshidabad-silk'),
        ', or read about our ',
        page('craftsmanship', '/about/craftsmanship'),
        ' to meet the weavers.',
      ),
    ],
  },
  {
    slug: 'jamdani-woven-air-of-bengal',
    daysAgo: 48,
    title: 'Jamdani: the woven air of Bengal',
    excerpt:
      'How weavers float patterns into fabric so fine it was once called "woven air" — and why each Jamdani is one of a kind.',
    cover: '1570212773364-e30cd076539e',
    coverAlt: 'A woman in a light Jamdani saree standing in soft daylight',
    seoTitle: 'Jamdani Saree: History, Weaving & How to Choose One',
    seoDescription:
      'The story of Jamdani, the “woven air” of Bengal: how its floating motifs are made by hand, its UNESCO recognition and how to pick one.',
    focusKeyword: 'jamdani saree',
    category: 'weave-guides',
    author: 'ananya-sen',
    tags: ['Jamdani', 'Cotton', 'Heritage'],
    shop: ['jamdani'],
    body: l => [
      p(
        'Jamdani is a supplementary-weft technique: the weaver lays extra threads by hand, one motif at a time, while the base fabric is woven. No drawing, no card — the pattern lives in the weaver’s memory. Browse our ',
        l.cat('Jamdani sarees', 'jamdani'),
        ' and you will see no two are quite the same.',
      ),
      h(2, 'A craft recognised by UNESCO'),
      p(
        'The traditional art of Jamdani weaving is on the ',
        out(
          'UNESCO list of Intangible Cultural Heritage',
          'https://ich.unesco.org/en/RL/traditional-art-of-jamdani-weaving-00879',
        ),
        '. In Bengal it is woven in Nadia and Burdwan, often by families who have done so for generations.',
      ),
      img(
        '1610189026205-27510cfc52f8',
        'Several handloom sarees in bright colours displayed together',
        'Each motif is inserted by hand as the cloth is woven.',
      ),
      h(2, 'How to choose one'),
      ul(
        [
          b('Count threads, not colours.'),
          ' A finer count (100s and above) feels lighter and drapes better.',
        ],
        [
          b('Check the motif edges.'),
          ' Handwoven motifs have tiny loose ends on the back.',
        ],
        [
          b('Start with a classic'),
          ' white or off-white base; it suits every occasion.',
        ],
      ),
      p(
        'Want to know more about the people behind the looms? Read about our ',
        page('craftsmanship', '/about/craftsmanship'),
        ', or learn how a Baluchori differs in our ',
        l.post('Baluchori buying guide', 'real-baluchori-vs-powerloom'),
        '.',
      ),
    ],
  },
  {
    slug: 'kantha-stitch-stories',
    daysAgo: 41,
    title: 'Kantha stitch: how running stitches tell a family’s story',
    excerpt:
      'Once a way to turn old sarees into quilts, kantha is now one of Bengal’s most loved embroideries. Here is how it is made.',
    cover: '1692992193981-d3d92fabd9cb',
    coverAlt: 'A colourful saree covered in fine hand embroidery',
    seoTitle: 'Kantha Stitch Saree: History, Technique & Care',
    seoDescription:
      'Kantha embroidery explained: its roots in Bengali homes, how the running stitch is done, how long a kantha saree takes and how to care for it.',
    focusKeyword: 'kantha stitch saree',
    category: 'behind-the-loom',
    author: 'arindam-roy',
    tags: ['Kantha', 'Embroidery', 'Heritage'],
    shop: ['kantha-stitch'],
    body: l => [
      p(
        '“Kantha” began at home. Women in rural Bengal layered worn-out sarees and dhotis and stitched them together into quilts, wraps and baby blankets. The thread came from the old borders; the designs came from their lives. Read more about the ',
        out('history of kantha', 'https://en.wikipedia.org/wiki/Kantha'),
        '.',
      ),
      h(2, 'One stitch, endless pictures'),
      p(
        'The technique is deceptively simple: a running stitch, in and out, again and again. Lines of tiny stitches fill whole areas, creating a gentle ripple across the fabric. Motifs include lotuses, fish, birds, the tree of life and scenes from village life.',
      ),
      img(
        '1617627143750-d86bc21e42bb',
        'Close-up of hand embroidery in pink and orange thread on silk',
        'Thousands of running stitches make a single motif.',
      ),
      h(2, 'How long does a kantha saree take?'),
      p(
        'A lightly embroidered border can take two weeks. A fully covered saree, worked by two or three women together, can take four to six months. That is why a hand-stitched kantha is never cheap, and why it becomes an heirloom.',
      ),
      quote(
        'Every kantha carries the hands of the women who made it. You can feel where one stopped and another began.',
      ),
      h(2, 'Caring for kantha'),
      ul(
        [
          b('Dry clean'),
          ' silk kantha; hand wash cotton kantha in cold water.',
        ],
        [
          b('Never iron directly'),
          ' on the embroidery — iron from the reverse, through a cloth.',
        ],
        [b('Fold with tissue'), ' between layers so the threads don’t catch.'],
      ),
      p(
        'See our ',
        l.cat('kantha stitch sarees', 'kantha-stitch'),
        ', each worked by hand by women’s collectives in Birbhum and Bolpur.',
      ),
    ],
  },
  {
    slug: 'swarnachori-vs-baluchori',
    daysAgo: 34,
    title: 'Swarnachori vs Baluchori: what the gold thread changes',
    excerpt:
      'They share the same storytelling pallu, so what makes a Swarnachori different — and when should you choose one?',
    cover: '1769500805415-0f9485e70e5b',
    coverAlt: 'A wine-coloured silk saree with a rich gold zari pallu',
    seoTitle: 'Swarnachori vs Baluchori Saree: Differences Explained',
    seoDescription:
      'Swarnachori and Baluchori compared: zari vs silk thread motifs, weight, price, occasions and care, so you can choose the right one.',
    focusKeyword: 'swarnachori saree',
    category: 'weave-guides',
    author: 'ananya-sen',
    tags: ['Swarnachori', 'Baluchori', 'Silk', 'Buying guide'],
    shop: ['swarnachori', 'baluchori'],
    body: l => [
      p(
        'If you know the Baluchori, you already know half of the ',
        l.cat('Swarnachori', 'swarnachori'),
        '. Both are woven in Bishnupur, both carry narrative panels in the pallu. The difference is in one word: swarna, gold.',
      ),
      h(2, 'Silk thread vs zari'),
      p(
        'A classic Baluchori weaves its figures in coloured silk thread, often in two or three shades. A Swarnachori weaves the same figures in ',
        b('zari'),
        ' — metallic thread, gold or silver toned. The result glows under light and reads from across a room.',
      ),
      img(
        '1641699862936-be9f49b1c38d',
        'A purple and gold silk saree with metallic zari work',
        'Zari motifs catch the light in a way silk thread cannot.',
      ),
      h(2, 'Side by side'),
      ul(
        [b('Weight:'), ' Swarnachori is heavier because of the zari.'],
        [b('Price:'), ' usually 30–60% higher for the same size of pallu.'],
        [
          b('Occasion:'),
          ' Baluchori suits daytime functions; Swarnachori is for weddings and evening events.',
        ],
        [
          b('Care:'),
          ' zari tarnishes; store Swarnachori wrapped in muslin, away from damp.',
        ],
      ),
      h(2, 'Which should you buy?'),
      p(
        'For a first heritage silk, a Baluchori is more versatile. For a wedding or a milestone, a Swarnachori makes the statement. Either way, check it is handwoven with our ',
        l.post(
          'five checks for a real Baluchori',
          'real-baluchori-vs-powerloom',
        ),
        ' — they apply to both.',
      ),
      p(
        'Our pick: ',
        l.prod(
          l.prodName('swarnachori', 0, 'a classic Swarnachori'),
          'swarnachori',
          0,
        ),
        '.',
      ),
    ],
  },
  {
    slug: 'bishnupuri-silk-temple-town',
    daysAgo: 27,
    title: 'Bishnupuri silk: the quiet weave of a temple town',
    excerpt:
      'Terracotta temples, Malla kings and a silk tradition that saved the Baluchori. A visit to Bishnupur’s looms.',
    cover: '1628477116196-48afe0d209e0',
    coverAlt: 'A terracotta-coloured silk saree in warm evening light',
    seoTitle: 'Bishnupuri Silk Saree: The Weave of Bishnupur, Bengal',
    seoDescription:
      'Discover Bishnupuri silk from Bishnupur, Bengal’s temple town: its history, how it is woven today and what makes it special.',
    focusKeyword: 'bishnupuri silk saree',
    category: 'behind-the-loom',
    author: 'arindam-roy',
    tags: ['Bishnupur', 'Silk', 'Heritage', 'Travel'],
    shop: ['bishnupuri-silk'],
    body: l => [
      p(
        'Four hours west of Kolkata, ',
        out('Bishnupur', 'https://en.wikipedia.org/wiki/Bishnupur,_Bankura'),
        ' is best known for its terracotta temples, built by the Malla kings in the seventeenth and eighteenth centuries. Walk a few lanes away from the temples and you hear another sound: the steady clack of looms.',
      ),
      h(2, 'The town that saved the Baluchori'),
      p(
        'In the early twentieth century, the Baluchori weave had almost died out in its original home near Murshidabad. Weavers in Bishnupur revived it, and the town has been its home ever since. Read our guide to ',
        l.post('spotting a real Baluchori', 'real-baluchori-vs-powerloom'),
        ' to see what they make.',
      ),
      img(
        '1679006831648-7c9ea12e5807',
        'A green silk saree with a fine woven border laid flat',
        'Bishnupuri silk: plain bodies, quietly detailed borders.',
      ),
      h(2, 'What makes Bishnupuri silk different'),
      p(
        'Alongside the elaborate Baluchori, Bishnupur’s weavers make simpler silks for everyday elegance: plain or lightly checked bodies with narrow woven borders, often in earthy temple colours — terracotta, mustard, deep green.',
      ),
      ul(
        [b('Lightweight'), ' and easy to drape.'],
        [b('Subtle borders'), ' inspired by temple carvings.'],
        [b('Natural sheen'), ' from mulberry or tussar silk.'],
      ),
      h(2, 'If you visit'),
      p(
        'Go in winter, when the weather is kind. The Bishnupur Mela in late December brings weavers, terracotta artists and musicians together in one place.',
      ),
      p('Browse our ', l.cat('Bishnupuri silk sarees', 'bishnupuri-silk'), '.'),
    ],
  },
  {
    slug: 'aatpoure-bengali-saree-drape',
    daysAgo: 20,
    title: 'How to drape a saree the Bengali way (aatpoure)',
    excerpt:
      'No front pleats, a pallu over both shoulders and a bunch of keys at the end: a step-by-step guide to the classic Bengali drape.',
    cover: '1609748341932-f0206c09412b',
    coverAlt:
      'A woman wearing a red and yellow saree in the traditional Bengali drape',
    seoTitle: 'Bengali Saree Draping (Aatpoure): Step-by-Step Guide',
    seoDescription:
      'Learn the traditional Bengali aatpoure saree drape step by step: no front pleats, the pallu brought round both shoulders, and tips to make it stay.',
    focusKeyword: 'bengali saree draping',
    category: 'styling',
    author: 'rituparna-das',
    tags: ['Draping', 'Styling', 'Festive'],
    shop: ['tant', 'murshidabad-silk'],
    body: l => [
      p(
        'The aatpoure drape is the one you see in old Bengali films and family photos: wide box pleats instead of front pleats, a pallu that wraps round both shoulders, and often a bunch of keys tied to the end. It looks grand, and it is easier than it looks.',
      ),
      h(2, 'What you need'),
      ul(
        [
          b('A saree of 5.5 to 6 metres,'),
          ' ideally a crisp cotton or a soft silk.',
        ],
        [b('A fitted blouse'), ' and a petticoat tied firmly at the waist.'],
        [b('Three or four safety pins.')],
      ),
      h(2, 'Step by step'),
      ol(
        [
          'Tuck the plain end into the petticoat at the right hip and wrap the saree once around your waist.',
        ],
        [
          'Instead of making front pleats, make three or four wide box pleats and tuck them in at the right side.',
        ],
        [
          'Bring the rest round your back, under the right arm, and throw the pallu over your left shoulder from the front.',
        ],
        [
          'Take the end of the pallu, bring it back under the right arm and over the right shoulder, so it falls down your front.',
        ],
        [
          'Pin the pallu at both shoulders. Traditionally, tie a bunch of keys (chabir gochha) to the end for weight.',
        ],
      ),
      img(
        '1739429942851-9083ee185d3d',
        'A woman in a draped saree walking in a park',
        'The pallu over both shoulders frames the face beautifully.',
      ),
      h(2, 'Which sarees work best'),
      p(
        'Crisp fabrics hold the box pleats: a starched ',
        l.post('tant saree', 'tant-everyday-cotton-sarees'),
        ' for daytime, or a ',
        l.cat('Murshidabad silk', 'murshidabad-silk'),
        ' for Puja and family events. Very soft silks slip, so pin generously.',
      ),
      quote(
        'Wear the aatpoure once and you will understand why our grandmothers never needed a dupatta.',
      ),
    ],
  },
  {
    slug: 'cotton-saree-care-starch-wash',
    daysAgo: 14,
    title: 'Cotton saree care: starch, wash and the shade of a tree',
    excerpt:
      'How to wash, starch and store handloom cotton so it stays crisp and keeps its colour, season after season.',
    cover: '1723922694741-d4faf396bab1',
    coverAlt: 'A sunflower-yellow cotton saree drying in soft shade',
    seoTitle: 'Cotton Saree Care: How to Wash, Starch & Store',
    seoDescription:
      'Keep handloom cotton sarees crisp and colourful: first wash, cold-water washing, rice starch at home, drying in shade and storing.',
    focusKeyword: 'cotton saree care',
    category: 'saree-care',
    author: 'rituparna-das',
    tags: ['Cotton', 'Care', 'Tant'],
    shop: ['tant', 'jamdani'],
    body: l => [
      p(
        'Handloom cotton is forgiving, but it rewards a little attention. These are the habits that keep a ',
        l.post('tant saree', 'tant-everyday-cotton-sarees'),
        ' or a cotton Jamdani looking new for years.',
      ),
      h(2, 'The first wash'),
      p(
        'Handloom dyes can bleed the first time. Soak the new saree alone in cold water with a spoonful of salt for thirty minutes, then rinse until the water runs clear. Never wash it with other clothes the first time.',
      ),
      h(2, 'Everyday washing'),
      ul(
        [b('Cold water only.'), ' Hot water fades colour and shrinks cotton.'],
        [b('Mild soap,'), ' never bleach or strong detergent.'],
        [b('Squeeze, don’t wring.'), ' Wringing breaks the fibres.'],
      ),
      img(
        '1739429945610-95901c2baf18',
        'A mint-green cotton saree hanging to dry outdoors',
        'Dry in the shade: direct sun fades handloom colours fast.',
      ),
      h(2, 'Starch at home'),
      p(
        'Bengali households have used rice starch (maar) for generations. Dilute the water left over from cooking rice, dip the saree, squeeze lightly and dry in the shade. For a lighter finish, use half the starch.',
      ),
      h(2, 'Storing'),
      p(
        'Fold cotton loosely and keep it in a dry cupboard with a few neem leaves to keep insects away. The same muslin and refolding rules from our ',
        l.post('silk care guide', 'silk-saree-care-guide'),
        ' help cotton too.',
      ),
    ],
  },
  {
    slug: 'bengali-bridal-saree-checklist',
    daysAgo: 8,
    title: 'Choosing a Bengali bridal saree: a stylist’s checklist',
    excerpt:
      'Red or not, silk or zari, how much to spend and when to start looking: a practical guide for brides and their families.',
    cover: '1646979200020-941e1deb2670',
    coverAlt: 'A bride in a scarlet silk saree with gold jewellery',
    seoTitle: 'Bengali Bridal Saree Guide: How to Choose Your Wedding Saree',
    seoDescription:
      'A stylist’s checklist for choosing a Bengali bridal saree: colours, Baluchori vs Swarnachori vs silk, budget, timing, trials and care.',
    focusKeyword: 'bengali bridal saree',
    category: 'styling',
    author: 'moumita-basu',
    tags: ['Bridal', 'Wedding', 'Silk', 'Buying guide'],
    shop: ['swarnachori', 'baluchori'],
    featured: true,
    body: l => [
      p(
        'A Bengali bride wears more than one saree over a wedding: the main ceremony, the bou bhaat reception, and often the morning rituals. Here is the checklist I give every bride I work with.',
      ),
      h(2, '1. Start three months ahead'),
      p(
        'Handwoven bridal sarees are made in small numbers. Start looking three months before the wedding so you have time for blouse fittings and any fall or pico work.',
      ),
      h(2, '2. Choose the colour with the ceremony'),
      ul(
        [b('Main ceremony:'), ' red or deep maroon is traditional, with gold.'],
        [
          b('Bou bhaat:'),
          ' this is where brides experiment — rani pink, emerald, royal blue or wine.',
        ],
        [
          b('Morning rituals:'),
          ' a lighter silk or a garad with a red border.',
        ],
      ),
      img(
        '1742287724816-4a8a1cc7ad5c',
        'A pink and black silk saree with heavy zari work',
        'The reception is the place to try a bolder colour.',
      ),
      h(2, '3. Pick the weave'),
      p(
        'For the wedding itself, many Bengali brides now choose a ',
        l.cat('Swarnachori', 'swarnachori'),
        ' for its gold storytelling pallu. A silk-thread Baluchori is lighter and lovely for the reception. Our ',
        l.post('Swarnachori vs Baluchori guide', 'swarnachori-vs-baluchori'),
        ' explains the difference.',
      ),
      h(2, '4. Check that it is handwoven'),
      p(
        'A bridal saree is an heirloom. Use our ',
        l.post(
          'five checks for a real Baluchori',
          'real-baluchori-vs-powerloom',
        ),
        ' before you pay.',
      ),
      h(2, '5. Do a full trial'),
      p(
        'Drape the saree with the blouse, jewellery and shoes at least two weeks before the day. Note where pins are needed and how the pallu falls in photos.',
      ),
      h(2, '6. Plan the after-care'),
      p(
        'After the wedding, air the saree for a day, then dry clean and store it in muslin. Our ',
        l.post('silk care guide', 'silk-saree-care-guide'),
        ' has the details. Questions? ',
        page('Message us on WhatsApp', '/contact/whatsapp'),
        ' and we will help you choose.',
      ),
    ],
  },
  {
    slug: 'durga-puja-five-days-five-sarees',
    daysAgo: 3,
    title: 'Durga Puja wardrobe: five days, five sarees',
    excerpt:
      'From Shashthi to Dashami, a saree for every day of Pujo — what to wear, why, and how to style it.',
    cover: '1771992204137-23ad12a8fb9c',
    coverAlt: 'A woman in a vermilion red saree at a festive celebration',
    seoTitle: 'Durga Puja Saree Guide: What to Wear Each Day of Pujo',
    seoDescription:
      'Plan your Durga Puja wardrobe: the right saree for Shashthi, Saptami, Ashtami, Navami and Dashami, from tant and Jamdani to garad and silk.',
    focusKeyword: 'durga puja saree',
    category: 'styling',
    author: 'rituparna-das',
    tags: ['Durga Puja', 'Festive', 'Styling'],
    shop: ['murshidabad-silk', 'jamdani', 'tant', 'baluchori'],
    body: l => [
      p(
        'For five days every autumn, Bengal dresses up. ',
        out('Durga Puja', 'https://en.wikipedia.org/wiki/Durga_Puja'),
        ' is a festival of pandal-hopping, family lunches and late nights — and every day has its own mood. Here is how I plan the five sarees.',
      ),
      h(2, 'Shashthi: easy cotton'),
      p(
        'The festival is just starting and you will be on your feet. Wear a light ',
        l.post('tant saree', 'tant-everyday-cotton-sarees'),
        ' in a bright colour.',
      ),
      h(2, 'Saptami: Jamdani'),
      p(
        'A ',
        l.cat('Jamdani', 'jamdani'),
        ' is festive but breathable, perfect for crowded pandals in the October heat.',
      ),
      h(2, 'Ashtami: red and white'),
      p(
        'Ashtami is the most important day, and the morning anjali calls for tradition: a ',
        l.post('garad or korial silk', 'murshidabad-silk-history'),
        ' with its off-white body and red border. Drape it the ',
        l.post('Bengali aatpoure way', 'aatpoure-bengali-saree-drape'),
        ' for the full effect.',
      ),
      img(
        '1610030469839-f909584b43f1',
        'A brick-red silk saree with a gold border laid out for a festival',
        'Ashtami morning: red, white and gold.',
      ),
      h(2, 'Navami: your grandest silk'),
      p(
        'Navami night is for dressing up. This is the evening for a ',
        l.cat('Baluchori', 'baluchori'),
        ' or a Swarnachori, with your best jewellery.',
      ),
      h(2, 'Dashami: red-bordered white'),
      p(
        'On the last day, married women play sindoor khela, smearing vermilion on each other’s faces. Wear a white saree with a red border that you don’t mind getting red — that is the point.',
      ),
      quote(
        'Pujo is not about one perfect saree. It is about five good days, and the right saree for each.',
      ),
      p(
        'Need it before the festival? Check our ',
        page('delivery times', '/shipping'),
        ' and order early.',
      ),
    ],
  },
];

async function main() {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL,
    }),
  });
  const journal = new JournalService(prisma as unknown as PrismaService);
  const slugs = POSTS.map(x => x.slug);
  try {
    // Remove old demo posts first (re-runs start clean, and --remove stops here).
    const old = await prisma.journalPost.findMany({
      where: {slug: {in: slugs}},
      select: {id: true},
    });
    for (const o of old) await journal.removePost(o.id);

    if (process.argv.includes('--remove')) {
      await prisma.journalAuthor.deleteMany({
        where: {slug: {in: AUTHORS.map(a => a.slug)}},
      });
      await prisma.journalCategory.deleteMany({
        where: {slug: {in: CATEGORIES.map(c => c.slug)}},
      });
      console.log(
        `Removed ${old.length} demo post(s), ${AUTHORS.length} authors and ${CATEGORIES.length} topics.`,
      );
      return;
    }

    const topicIds = new Map<string, string>();
    for (const c of CATEGORIES) {
      const row = await prisma.journalCategory.upsert({
        where: {slug: c.slug},
        create: c,
        update: {name: c.name, description: c.description},
      });
      topicIds.set(c.slug, row.id);
    }
    const authorIds = new Map<string, string>();
    for (const a of AUTHORS) {
      const row = await prisma.journalAuthor.upsert({
        where: {slug: a.slug},
        create: a,
        update: a,
      });
      authorIds.set(a.slug, row.id);
    }

    // Live shop data for links and "Shop this story".
    const shopSlugs = [...new Set(POSTS.flatMap(x => x.shop))];
    const shopCats = await prisma.category.findMany({
      where: {slug: {in: shopSlugs}, status: 'PUBLISHED'},
      select: {id: true, slug: true},
    });
    const catBySlug = new Map(shopCats.map(c => [c.slug, c]));
    const productsBySlug = new Map<
      string,
      {id: string; slug: string; name: string}[]
    >();
    for (const s of shopSlugs) {
      productsBySlug.set(
        s,
        await prisma.product.findMany({
          where: {status: 'PUBLISHED', category: {slug: s}},
          select: {id: true, slug: true, name: true},
          take: 4,
          orderBy: {createdAt: 'asc'},
        }),
      );
    }
    const postIds = new Map<string, string>();

    const linker: Linker = {
      cat: (text, slug) => {
        const c = catBySlug.get(slug);
        return c
          ? link(text, {
              href: `/sarees/${c.slug}`,
              target: null,
              rel: null,
              internalType: 'CATEGORY',
              internalId: c.id,
            })
          : page(text, '/sarees');
      },
      prod: (text, catSlug, i = 0) => {
        const pr = productsBySlug.get(catSlug)?.[i];
        return pr
          ? link(text, {
              href: `/products/${pr.slug}`,
              target: null,
              rel: null,
              internalType: 'PRODUCT',
              internalId: pr.id,
            })
          : linker.cat(text, catSlug);
      },
      prodName: (catSlug, i = 0, fallback = 'this saree') =>
        productsBySlug.get(catSlug)?.[i]?.name ?? fallback,
      post: (text, slug) => {
        const id = postIds.get(slug);
        if (!id)
          throw new Error(
            `Post "${slug}" must be created before a post that links to it`,
          );
        return link(text, {
          href: `/journal/${slug}`,
          target: null,
          rel: null,
          internalType: 'POST',
          internalId: id,
        });
      },
    };

    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    for (const x of POSTS) {
      const productIds = [
        ...new Set(
          x.shop.flatMap(s => (productsBySlug.get(s) ?? []).map(pr => pr.id)),
        ),
      ].slice(0, 4);
      // Morning publish times look natural (09:00–11:00).
      const publishedAt = new Date(now - x.daysAgo * day);
      publishedAt.setHours(9 + (x.daysAgo % 3), 0, 0, 0);
      const saved = await journal.createPost({
        slug: x.slug,
        title: x.title,
        excerpt: x.excerpt,
        coverImageUrl: unsplash(x.cover),
        coverAlt: x.coverAlt,
        status: 'PUBLISHED',
        publishedAt: publishedAt.toISOString(),
        isFeatured: !!x.featured,
        seoTitle: x.seoTitle,
        seoDescription: x.seoDescription,
        focusKeyword: x.focusKeyword,
        categoryId: topicIds.get(x.category) ?? null,
        authorId: authorIds.get(x.author) ?? null,
        tags: x.tags,
        productIds,
        content: doc(...x.body(linker)),
      });
      postIds.set(x.slug, saved.id ?? '');
    }

    // Demo posts were "written" on their publish date, so don't show an "Updated today" line.
    await prisma.$executeRaw`UPDATE "JournalPost" SET "updatedAt" = "publishedAt" WHERE slug = ANY(${slugs})`;

    console.log(
      `Seeded ${POSTS.length} posts, ${AUTHORS.length} authors and ${CATEGORIES.length} topics.`,
    );
    for (const x of POSTS) console.log(`  /journal/${x.slug}  (${x.author})`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

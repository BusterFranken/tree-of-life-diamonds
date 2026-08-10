export type ContentPage = {
  slug: string;
  title: string;
  eyebrow?: string;
  paragraphs: string[];
  image?: string;
  dark?: boolean;
  cta?: string;
  sections?: { title: string; paragraphs: string[]; image?: string }[];
};

export const contentPages: ContentPage[] = [
  {
    slug: "4cs",
    title: "GIA Creators of the 4C's",
    dark: true,
    image: "/assets/67d2f0b1c4e910a7ce27c71b_Diamant-expert-met-loup.jpg",
    paragraphs: [
      "In the 1940s, GIA established the “4Cs” and the International Diamond Grading System™ up to this day the worldwide standard for evaluating diamond quality.",
    ],
    sections: [
      {
        title: "HOW TO CHOOSE A DIAMOND",
        paragraphs: [
          "Carat: Determines size",
          "Color: Rated from colorless to light colored.",
          "Clarity: Look for as few inclusions as possible",
          "Cut: Affects brilliance; choose from shapes such as round,princess, oval.",
          "Certificate: Get a international recognized quality certificate",
        ],
      },
      {
        title: "Color Gradations",
        paragraphs: [
          "1. Colorless (D-F): Very rare and valuable, with nodiscernible color.",
          "2. Near colorless (G-J) Small color tones, difficult todistinguish, excellent value.",
          "3. Light Yellow (K-M): Light yellow tones, stillbeautiful but less valuable.",
          "4. Very Light to Light Yellow (N-R) Morepronounced yellow tones, more affordable.",
          "5. Yellow (S-Z): Strong yellow color, less traditionalfor jewellery.",
        ],
      },
      {
        title: "Facetes of the GIA",
        paragraphs: [
          "1. .Expertise in Gemology: Demonstration of GIA’s deepknowledge in diamond grading.",
          "2. Technological Processes: Advanced equipment ad techniques used in analyzing gemstones.",
          "3. Certification: Explanation of the importance of GIA certification for reliability and authenticity.",
          "4. Educational Insights: Educational elements to educateviewers about gemstone characteristics.",
        ],
      },
      {
        title:
          "Learn more about the difference between laboratory-grown diamonds and authentic natural diamonds",
        paragraphs: [
          "Real diamond are not for everybody",
          '"Synthetic diamonds do not appreciate in value like naturaldiamonds because they can be created in unlimited quantities. They are not subject to the same supply limitations as natural diamonds."',
          "Natural diamonds are not for people who want to savemoney, natural diamonds are for wealthy people who havemoney and want to spend it on someone they love.",
          "Red: Martin Rapaport CEO and chairman of the RapaportGroup",
        ],
      },
    ],
  },
  {
    slug: "bespoke",
    title: "Bespoke Jewellery",
    dark: true,
    image: "/assets/67e274d28f2300b68b1a74ca_Alliances-femme-1.webp",
    paragraphs: [
      "Diamond rings today can also be fresh, stylish, dynamic and diverse in design, making iteasier for you to choose and design a ring as unique as you.",
      "We will be with you at every step of the process, together we will create jewellery that istruly unique.",
    ],
    sections: [
      {
        title: "Share your ideas and Inspiration online",
        image: "/assets/67e276222cba8ce6ecb42cb9_at-2-1734974299.jpg",
        paragraphs: [
          "If you can’t make it to our office, this is the next best thing.",
          "Spend time with our team online to share and difine your ideas.",
          "Tree of Life Diamonds client support is available 24/7 to coordinate your requests,making every assignment an inspiring and seamless experience.",
        ],
      },
    ],
    cta: "Book an appointment",
  },
  {
    slug: "unearthed-marvels",
    title: "Symbol of Love and Strength",
    dark: true,
    image:
      "/assets/67d423dc725b4244f4cf5eb9_Who-should-wear-White-Sapphire-and-Diamond-Gemstone.jpg.webp",
    paragraphs: [
      "Natural diamonds have always fascinated mankind and have been a symbol of love andstrength. The word ‘diamond’ comes from the Greeks, who named the stone ‘adamas,’ meaningunbreakable or unalterable—just like love—and believed diamonds were splinters from starsthat fell from the sky.",
      "Ancient Egyptians believed diamonds represented the sun and signified power and courage. InIndia, they were considered divine objects and worn as talismans to ward off evil spirits. Othercultures thought that the stone’s brilliance meant that a diamond could illuminate the mind andprovide clarity.",
      "This idea that natural diamonds, sourced from the Earth carry a power and energy still holdstoday. You can feel it when you hold the stone and wearing a diamond, as an engagement ring,necklace, bracelet, or earring, brings on a confident aura and a certain poise only possible withnatural diamonds.",
    ],
  },
  {
    slug: "code-of-origine",
    title: "Code of origine",
    image:
      "/assets/67d42ae911220f7da063febc_1280x720-CS-Tracability1-20240812114605.webp",
    paragraphs: [
      "The GIA Diamond Origine Report for your diamond includes this independent and objectiveanalysis in addition to confirming the country of its origine.",
      "Only a certified statement of the diamonds Origine guarantees that a fair part of the diamondsrevenues is spend on: education, environmental and wildlife projects, improvement ofinfrastructures, economic growth and over all living standards of the countries people.",
    ],
    cta: "Diamonds do good",
  },
  {
    slug: "real-rare-and-responsable",
    title: "Real, rare and responsable",
    dark: true,
    image: "/assets/67d42976c77645f4d168ba78_Diamant-verkopen-afbeelding.webp",
    paragraphs: [
      "Natural diamonds are inherently real, embodying the essence of existence, having predated alllife on Earth. They possess a rare and unparalleled authenticity and are finite geological marvelsas real as time and creation itself. Billions of years ago, through extreme heat and pressure deepwithin the Earth’s core, carbon was shaped into brilliant gems we call diamonds. Projectedtowards Earth’s surface through prehistoric volcanic activity.",
      "These natural phenomena are the most ancient and precious treasures you’ll ever touch, letalone own.",
      "The scarcity of their creation adds to their mystique, as the entire global yield of diamondsweighing 1 carat and above would only fill an exercise ball.",
      "This limited quantity underscores their finite nature, making each natural diamond a trulyexceptional and treasured product of the Earth. The remarkable journey of these gems from the Earth’s depths to our hands is a story of exceptional fortune and underscores these timelessgems’ extraordinary nature.",
      "The first official discovery of diamonds, and who uncovered them is still unknown. The firstdiamond itself could be on your finger right now! However, we know that humans first discoverednatural diamonds in caves in India nearly 4,000 years ago. Still, billions of years had passed fromwhen they were formed to this pivotal moment of discovery.",
      "Most diamonds made their way toward the Earth’s surface via ancient volcanoes. As thevolcanoes blasted toward the surface, diamonds in their path were trapped in the magma andtransported to the surface.",
    ],
  },
];

export const pageBySlug = (slug: string) =>
  contentPages.find((page) => page.slug === slug);

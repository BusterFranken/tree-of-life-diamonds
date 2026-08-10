import Image from "next/image";
import Link from "next/link";
import { ProductCard } from "@/components/product-card";
import { diamonds, rings } from "@/data/products";

export default function HomePage() {
  return (
    <main>
      <section className="home-hero" data-visual="hero">
        <div>
          <h1>
            The rise of a new
            <br />
            <em>generation</em>
          </h1>
        </div>
      </section>
      <section className="story-section" data-visual="story">
        <div className="story-intro">
          <h2>
            Each tree of life
            <br />
            diamond has{" "}
            <em>
              a story
              <br />
              worth telling
            </em>
          </h2>
        </div>
        <StoryBlock
          title="Unhearted marvels"
          href="/unearthed-marvels"
          image="/assets/67d059d1fa691f8c054509fd_source-rough-plus-loup-Afbeelding1.png"
        >
          Each Tree of Life diamond emanates a captivating authenticand
          time-less beauty that transcends generations and trends. Throughout
          history natural diamonds are a symbol of love,connection, celebration
          and permanence,The intrinsic value of a Tree of Life diamond is
          unparalleled.
        </StoryBlock>
        <StoryBlock
          reverse
          title="Code of Origine"
          href="/code-of-origine"
          image="/assets/67d429f91c151dc478b03d49_LAB190042_DOR_Book_Botswana_v1_faa9c585-c231-4ebb-9d64-923d27469ae8_2000x2000.webp"
        >
          A tree of life diamond comes with a rare, innovative diamondorigine
          and ore a blockchain code unique to your diamond. It provides a bullit
          proof assurance of it’s source and that it is anatural diamond.
        </StoryBlock>
        <StoryBlock
          title="A perfect Provenance"
          href="/real-rare-and-responsable"
          image="/assets/67d05a954d32f9cbf2ecdec9_BOX-SET-p-1600.jpg"
        >
          To ensure the quality, integrity, ethical standards and origine, all
          diamonds are certified by the highest independent diamond
        </StoryBlock>
      </section>
      <CollectionPreview
        title="Diamonds"
        href="/diamonds"
        description="To ensure the integrity and ethical provenance of its diamonds, Tree of Life diamonds subjects its diamonds to rigorous certification processes from reputable third-party organizations such as the Gemological Institute of America (GIA) and Rapaport."
        products={diamonds.slice(0, 8)}
      />
      <CollectionPreview
        title="Rings"
        href="/rings"
        products={rings.slice(0, 8)}
      />
      <section className="quote-banner" data-visual="editorial-media">
        <blockquote>
          &quot;De eer is de <em>diamand</em> die de <em>deugd</em> om haar
          vinger draagt.&quot;
        </blockquote>
        <span>Voltaire – Filosoof</span>
      </section>
      <section className="special-section">
        <h2>
          This is what <em>makes us special</em>
        </h2>
        <div className="special-grid" data-visual="feature-grid">
          <Feature number="01" title="Tree of life diamonds">
            New generation diamonds with unique blockchain provenance from Tracr
            and internationally indisputable GIA certificates.
          </Feature>
          <Feature
            number="02"
            title="Exclusive access to top diamond exchanges"
          >
            Direct contacts with various internationally renowned diamantaires.
          </Feature>
          <Feature
            number="03"
            title="International valuation and high-end expertise"
          >
            Start with our online value calculator or get a detailed valuation
            from an expert.
          </Feature>
        </div>
      </section>
      <section className="testimonials" data-visual="testimonial">
        <h2>
          What our <em>customers</em> say
        </h2>
        {[1, 2, 3].map((value) => (
          <article className="testimonial-card" key={value}>
            <Image
              src="/assets/66b0c131a7c86290e8d05a45_profile-img.png"
              alt=""
              width={80}
              height={80}
            />
            <blockquote>
              “Lorem Ipsum is simply dummy text of the printing and typesetting
              industry.”<small>Jenny Wilson</small>
            </blockquote>
          </article>
        ))}
      </section>
    </main>
  );
}

function StoryBlock({
  title,
  href,
  image,
  children,
  reverse = false,
}: {
  title: string;
  href: string;
  image: string;
  children: React.ReactNode;
  reverse?: boolean;
}) {
  return (
    <article
      className={reverse ? "story-block reverse" : "story-block"}
      data-visual="story"
    >
      <div>
        <h3>{title}</h3>
        <p>{children}</p>
        <Link href={href}>Read more</Link>
      </div>
      <Image src={image} alt="" width={680} height={680} />
    </article>
  );
}
function CollectionPreview({
  title,
  href,
  description,
  products,
}: {
  title: string;
  href: string;
  description?: string;
  products: typeof diamonds;
}) {
  return (
    <section className="collection-preview">
      <div className="collection-heading">
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        <Link href={href}>
          VIEW COLLECTION <span>⟶</span>
        </Link>
      </div>
      <div className="product-carousel">
        {products.map((product) => (
          <ProductCard compact key={product.slug} product={product} />
        ))}
      </div>
      <div className="carousel-track">
        <span />
      </div>
    </section>
  );
}
function Feature({
  number,
  title,
  children,
}: {
  number: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <article>
      <span>{number}</span>
      <h3>{title}</h3>
      <p>{children}</p>
    </article>
  );
}

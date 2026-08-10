import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ContactForm } from "@/components/contact-form";
import { contentPages, pageBySlug } from "@/data/pages";
import { AboutPage } from "@/components/about-page";
import { DiamondsGoodPage } from "@/components/diamonds-good-page";
import { TermsPage } from "@/components/terms-page";

const special = [
  "about",
  "diamonds-do-good",
  "contact",
  "terms-and-conditions",
];
export function generateStaticParams() {
  return [
    ...contentPages.map(({ slug }) => ({ page: slug })),
    ...special.map((page) => ({ page })),
  ];
}
export default async function PublicPage({
  params,
}: {
  params: Promise<{ page: string }>;
}) {
  const { page: slug } = await params;
  if (slug === "about") return <AboutPage />;
  if (slug === "diamonds-do-good") return <DiamondsGoodPage />;
  if (slug === "terms-and-conditions") return <TermsPage />;
  if (slug === "contact") return <Contact />;
  const page = pageBySlug(slug);
  if (!page) notFound();
  if (slug === "code-of-origine") return <CodeOfOriginPage page={page} />;

  return (
    <main className={`editorial-page${page.dark ? " dark" : ""} page-${slug}`}>
      <section className="source-editorial-hero" data-visual="hero">
        <div className="source-editorial-hero-media">
          <EditorialImage src={page.image} priority />
        </div>
        <div className="source-editorial-hero-title">
          <EditorialTitle slug={slug} title={page.title} />
        </div>
      </section>

      {slug === "4cs" ? (
        <FourCsBody page={page} />
      ) : (
        <section className="source-editorial-copy" data-visual="story">
          {page.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
          {slug !== "bespoke" && (
            <div className="button-row">
              <Link className="dark-button" href="/diamonds">
                View Diamonds
              </Link>
              <Link className="secondary-button" href="/rings">
                View Rings
              </Link>
            </div>
          )}
        </section>
      )}

      {slug === "bespoke" && page.sections?.[0] && (
        <section className="source-bespoke-story" data-visual="story">
          <div className="source-bespoke-media" data-visual="editorial-media">
            <EditorialImage src={page.sections[0].image} />
          </div>
          <div>
            <h2>
              Share your ideas and <em>Inspiration</em> online
            </h2>
            {page.sections[0].paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
            <div className="button-row source-bespoke-actions">
              <Link className="dark-button" href="/contact">
                Customization proces
              </Link>
              <Link className="secondary-button" href="/contact">
                Book an appointment
              </Link>
            </div>
          </div>
        </section>
      )}

      {slug === "4cs" && (
        <section
          className="quote-banner four-c-quote"
          data-visual="editorial-media"
        >
          <blockquote>
            &quot;Honor is the <em>diamond</em> that virtue <em>wears</em> on
            her finger.&quot;
          </blockquote>
          <span>Voltaire – Filosoof</span>
        </section>
      )}
    </main>
  );
}

function EditorialImage({
  src,
  priority = false,
}: {
  src?: string;
  priority?: boolean;
}) {
  if (!src) return null;
  return (
    <Image
      src={src}
      alt=""
      fill
      priority={priority}
      sizes="(max-width: 767px) 100vw, 90vw"
    />
  );
}

const fourCVideos = [
  "https://players.brightcove.net/1799386198001/default_default/index.html?videoId=3102390061001",
  "https://players.brightcove.net/1799386198001/default_default/index.html?videoId=3102218757001",
  "https://players.brightcove.net/1799386198001/default_default/index.html?videoId=6099148054001",
  "https://www.youtube.com/embed/jEmq4hau-JQ?si=W0WKVhP0DtV_u9h5&modestbranding=1&rel=0&iv_load_policy=3",
];

function FourCsBody({
  page,
}: {
  page: NonNullable<ReturnType<typeof pageBySlug>>;
}) {
  const sections = page.sections ?? [];
  return (
    <>
      <section className="source-four-c-content" data-visual="story">
        <div className="source-four-c-intro">
          {page.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
          <div className="button-row">
            <Link className="dark-button" href="/diamonds">
              View Diamonds
            </Link>
            <Link className="secondary-button" href="/rings">
              View Rings
            </Link>
          </div>
        </div>
        <div className="source-four-c-grid">
          {sections.slice(0, 3).map((section, index) => (
            <section className="source-four-c-row" key={section.title}>
              <div
                className="source-four-c-video"
                data-visual="editorial-media"
              >
                <iframe
                  src={fourCVideos[index]}
                  title={`${section.title} film`}
                  allowFullScreen
                />
              </div>
              <div className="source-four-c-copy">
                <h2>{section.title}</h2>
                {section.paragraphs.map((paragraph) => (
                  <FourCParagraph key={paragraph} text={paragraph} />
                ))}
              </div>
            </section>
          ))}
        </div>
      </section>
      {sections[3] && (
        <section className="four-c-final" data-visual="story">
          <p className="four-c-lead">{sections[3].title}</p>
          <div className="four-c-final-row">
            <div>
              <h2>{sections[3].paragraphs[0]}</h2>
              {sections[3].paragraphs.slice(1).map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </div>
            <div className="source-four-c-video" data-visual="editorial-media">
              <iframe
                src={fourCVideos[3]}
                title="Natural and laboratory-grown diamonds film"
                allowFullScreen
              />
            </div>
          </div>
        </section>
      )}
    </>
  );
}

function CodeOfOriginPage({
  page,
}: {
  page: NonNullable<ReturnType<typeof pageBySlug>>;
}) {
  return (
    <main className="editorial-page page-code-of-origine">
      <section className="source-editorial-spacer" data-visual="hero" />
      <section className="source-code-story" data-visual="story">
        <div>
          <EditorialTitle slug={page.slug} title={page.title} />
          {page.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
          {page.cta && (
            <Link
              className="dark-button editorial-cta"
              href="/diamonds-do-good"
            >
              {page.cta}
            </Link>
          )}
        </div>
        <div className="source-code-media" data-visual="editorial-media">
          <EditorialImage src={page.image} />
        </div>
      </section>
      <section className="source-editorial-video" data-visual="editorial-media">
        <video controls preload="none">
          <source
            src="https://www.dropbox.com/scl/fi/ori3sqdv4yvmdos7yysml/PROMO-VIDEO-TREE-OF-LIFE.mp4?rlkey=2iw4825zczscdfqj3udb80axi&st=swbbgsuy&raw=1"
            type="video/mp4"
          />
          Je browser ondersteunt deze video niet.
        </video>
      </section>
    </main>
  );
}

function EditorialTitle({ slug, title }: { slug: string; title: string }) {
  if (slug === "4cs") {
    return (
      <h1>
        GIA Creators of the
        <br />
        <em>4C&apos;s</em>
      </h1>
    );
  }
  if (slug === "bespoke") {
    return (
      <h1>
        <em>Bespoke</em> Jewellery
      </h1>
    );
  }
  if (slug === "code-of-origine") {
    return (
      <h1>
        Code of <em>origine</em>
      </h1>
    );
  }
  if (slug === "unearthed-marvels") {
    return (
      <h1>
        <em>Symbol</em> of Love and Strength
      </h1>
    );
  }
  if (slug === "real-rare-and-responsable") {
    return (
      <h1>
        Real, rare and <em>responsable</em>
      </h1>
    );
  }
  return <h1>{title}</h1>;
}

function FourCParagraph({ text }: { text: string }) {
  const separator = text.indexOf(":");
  if (separator < 0) return <p>{text}</p>;
  return (
    <p>
      <strong>{text.slice(0, separator + 1)}</strong>
      {text.slice(separator + 1)}
    </p>
  );
}

function Contact() {
  return (
    <main className="contact-page">
      <section className="contact-top">
        <div>
          <h1>
            Get in <em>touch</em>
          </h1>
          <p>
            Schedule an Appointment or Ask Your Question Please use the form
            below to schedule an appointment or ask your question. We will
            contact you as soon as possible.
          </p>
          <div className="contact-addresses">
            <address>
              <strong>EINDHOVEN</strong>
              <br />
              DR HOLTROPLAAN 1<br />
              15652XR, EINDHOVEN
              <br />
              THE NETHERLANDS
              <br />
              +31 6 81197290
            </address>
            <address>
              <strong>ANTWERPEN</strong>
              <br />
              ANTWERP TOWER SQ
              <br />
              FRANKRIJKLEI 5<br />
              2000 ANTWERPEN
              <br />
              BELGIUM
            </address>
          </div>
        </div>
        <ContactForm />
      </section>
      <div
        className="contact-image"
        role="img"
        aria-label="A diamond held between tweezers"
      />
    </main>
  );
}

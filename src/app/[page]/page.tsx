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
  const showCollectionButtons = !["bespoke", "code-of-origine"].includes(slug);
  return (
    <main className={`editorial-page${page.dark ? " dark" : ""} page-${slug}`}>
      <section className="editorial-hero">
        <div className="editorial-image">
          {page.image && (
            <Image
              src={page.image}
              alt=""
              fill
              priority
              sizes="(max-width: 768px) 100vw, 50vw"
            />
          )}
        </div>
        <div className="editorial-copy">
          <EditorialTitle slug={slug} title={page.title} />
          {page.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
          {showCollectionButtons && (
            <div className="button-row">
              <Link className="dark-button" href="/diamonds">
                View Diamonds
              </Link>
              <Link className="secondary-button" href="/rings">
                View Rings
              </Link>
            </div>
          )}
          {slug === "code-of-origine" && page.cta && (
            <Link
              className="dark-button editorial-cta"
              href="/diamonds-do-good"
            >
              {page.cta}
            </Link>
          )}
        </div>
      </section>
      {page.sections?.map((section, index) =>
        slug === "4cs" && index === 3 ? (
          <section className="four-c-final" key={section.title}>
            <p className="four-c-lead">{section.title}</p>
            <div>
              <h2>{section.paragraphs[0]}</h2>
              {section.paragraphs.slice(1).map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </div>
          </section>
        ) : (
          <section
            className={`editorial-section${index % 2 ? " alternate" : ""}${slug === "bespoke" ? " reverse" : ""}`}
            key={section.title}
          >
            <div>
              <span>{String(index + 1).padStart(2, "0")}</span>
              <EditorialSectionTitle slug={slug} title={section.title} />
              {section.paragraphs.map((paragraph) =>
                slug === "4cs" ? (
                  <FourCParagraph key={paragraph} text={paragraph} />
                ) : (
                  <p key={paragraph}>{paragraph}</p>
                ),
              )}
              {slug === "bespoke" && (
                <div className="button-row">
                  <Link className="dark-button" href="/contact">
                    Customization proces
                  </Link>
                  <Link className="secondary-button" href="/contact">
                    Book an appointment
                  </Link>
                </div>
              )}
            </div>
            {section.image && (
              <div className="section-image">
                <Image src={section.image} alt="" fill sizes="50vw" />
              </div>
            )}
          </section>
        ),
      )}
      {slug === "code-of-origine" && (
        <section
          className="editorial-video"
          aria-label="Tree of Life Diamonds film"
        >
          <video controls preload="none">
            <source
              src="https://www.dropbox.com/scl/fi/ori3sqdv4yvmdos7yysml/PROMO-VIDEO-TREE-OF-LIFE.mp4?rlkey=2iw4825zczscdfqj3udb80axi&st=swbbgsuy&raw=1"
              type="video/mp4"
            />
            Your browser does not support embedded video.
          </video>
        </section>
      )}
      {slug === "4cs" && (
        <section className="quote-banner four-c-quote">
          <blockquote>
            “Honor is the <em>diamond</em> that virtue <em>wears</em> on her
            finger.”
          </blockquote>
          <span>Voltaire – Filosoof</span>
        </section>
      )}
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

function EditorialSectionTitle({
  slug,
  title,
}: {
  slug: string;
  title: string;
}) {
  if (slug === "bespoke") {
    return (
      <h2>
        Share your ideas and <em>Inspiration</em> online
      </h2>
    );
  }
  return <h2>{title}</h2>;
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

import Image from "next/image";

export function AboutPage() {
  return (
    <main className="about-page">
      <section className="about-hero" data-visual="hero">
        <h1>
          <em>About</em> tree of life
          <br />
          diamonds
        </h1>
        <div className="about-profile">
          <Image
            src="/assets/67dbf068450c635593b34a67_OVER-ONS-ralph-franken-headshot-recent.jpg"
            alt="Rafaël Franken"
            width={250}
            height={250}
          />
          <div>
            <h2>Rafaël Franken</h2>
            <strong>FOUNDER: TREE OF LIFE DIAMONDS</strong>
            <p className="about-profile-copy">
              What defines us above all else.
              <br />
              <br />
              It is the joy of co-creativity that drives us, a joy that comes
              with being a part of an uplifting and valuable change in the
              diamond industry. The joy of realizing it together with committed
              partners and our very much appreciated customers.
              <br />
              <br />
              Due to the call for change we decided to source and distribute
              “the new generation” authentic natural diamonds under the brand
              name Tree of Life Diamonds.
              <br />
              <br />
              Welcome in the fascinating diamond world of Antwerp where
              tradition is challanged by the spirit of time.
              <br />
              <br />
              Our Tree of Life Diamonds client support is avalable 24/7 to share
              its vision and insights with you and to make every assignment an
              uplifting and seamless experience.
            </p>
          </div>
        </div>
      </section>

      <section className="about-partners" data-visual="feature-grid">
        <div>
          <h2>
            This is what <em>makes us special</em>
          </h2>
          <div className="partner-grid">
            <article>
              <Image
                src="/assets/67dc0c86ed1a4b20743221d6_ZENDINGEN-White-gloves-services-.jpeg"
                alt="White glove jewellery handling"
                width={700}
                height={466}
              />
              <h3>Appreciated partners</h3>
              <p>
                I worked with Malca Amit for years in the time I was stationed
                in HongKong.
                <br />
                <br />
                There personal care and specialized international handling of
                high value goods was unparalleled.
                <br />
                <br />
                Creating peace of mind in our business is a must.
              </p>
            </article>
            <article>
              <Image
                src="/assets/67dc0c0de5ad4c300bab8eb4_antwerp-world-of-diamonds.jpg"
                alt="Antwerp diamond district"
                width={700}
                height={466}
              />
              <h3>Direct Acces</h3>
              <p>
                Antwerp hosts 4 of the best known exchanges in the world. Only
                members of the exchange are allowed to trade.
                <br />
                <br />
                Our long term personal ralation with a select number of
                distinguist diamond axchange members enables us to deliver an
                exeptional bespoke diamond-jewelleryservice.
              </p>
            </article>
          </div>
        </div>
      </section>

      <section className="about-banner" data-visual="editorial-media">
        <h2>
          Lorem Ipsum is
          <br />
          simply dummy text
        </h2>
      </section>

      <section className="about-service-panel" data-visual="story">
        <h2>
          White glove
          <br />
          <em>service</em>
        </h2>
        <div>
          <Service title="Value Transport">
            Malca-Amit is a globally operating logistics and security company
            specializing in serving the luxury goods industry, high-net-worth
            individuals, and international banks. They offer a wide range of
            specialized services delivered by a team of experts.
          </Service>
          <Service title="100% Insured">
            Malca-Amit can assume full liability for your shipments during
            transport, with our goods liability 100% underwritten by Lloyd’s of
            London. With your unique house air waybill number, you can track
            your shipment online from any internet-enabled device and receive
            minute-by-minute status reports.
          </Service>
          <Service title="White Glove Service">
            Our rapid, comprehensive, and secure door-to-door pickup and
            delivery ensure the safe delivery of your goods anywhere in the
            world. The services include: overnight secure door-to-door delivery,
            secure delivery from pickup to airport, airport pickup to final
            destination, and hand-carry courier services. For more information
            and options, please contact Brilliancetrade.
          </Service>
        </div>
      </section>
    </main>
  );
}

function Service({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <article>
      <h3>{title}</h3>
      <p>{children}</p>
    </article>
  );
}

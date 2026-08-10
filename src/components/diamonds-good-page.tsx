import Image from "next/image";

const lorem =
  "Eget quis mi enim, leo lacinia pharetra, semper. Eget in volutpat mollis at volutpat lectus velit, sed auctor. Porttitor fames arcu quis fusce augue enim. Quis at habitant diam at. Suscipit tristique risus, at donec. In turpis vel et quam imperdiet. Ipsum molestie aliquet sodales id est ac volutpat.";

export function DiamondsGoodPage() {
  return (
    <main className="good-page">
      <section className="good-intro" data-visual="hero">
        <h1>
          Diamonds doing <em>good</em>
        </h1>
        <div>
          <p>
            When you buy a diamond of known origine you have a directinpact on
            the development of communities in that country.
          </p>
          <p>
            This helps millions of peopleproviding jobs, building
            infrastructure, educating young people , bringing health systemsto
            whole populations
          </p>
        </div>
      </section>
      <section className="good-video" data-visual="editorial-media">
        <video controls preload="metadata">
          <source
            src="https://www.dropbox.com/scl/fi/ori3sqdv4yvmdos7yysml/PROMO-VIDEO-TREE-OF-LIFE.mp4?rlkey=2iw4825zczscdfqj3udb80axi&st=swbbgsuy&raw=1"
            type="video/mp4"
          />
        </video>
      </section>
      <section className="good-story" data-visual="story">
        <article>
          <h2>
            The story of <em>your</em> diamond
          </h2>
          <p>
            Mi tincidunt elit, id quisque ligula ac diam, amet. Vel etiam
            suspendisse morbi eleifend faucibus eget vestibulum felis. Dictum
            quis montes, sit sit. Tellus aliquam enim urna, etiam. Mauris
            posuere vulputate arcu amet, vitae nisi, tellus tincidunt. At
            feugiat sapien varius id.
          </p>
          <p>{lorem}</p>
          <figure>
            <Image
              src="/assets/66b1ed7329c9d02439a4a60e_botswana-nature.png"
              alt="Botswana landscape"
              width={900}
              height={468}
            />
            <figcaption>Image caption goes here</figcaption>
          </figure>
          <p>{lorem}</p>
          <h2>Heading 2</h2>
          <p>{lorem}</p>
        </article>
      </section>
    </main>
  );
}

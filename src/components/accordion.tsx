import Link from "next/link";

export function ProductAccordions() {
  return (
    <div className="product-accordions">
      <details>
        <summary>SIZE &amp; FIT</summary>
        <div>
          <h3>Get a free plastic ring sizer mailed to you.</h3>
          <p>
            Our free plastic ring sizer makes determining ring size a breeze.
            Simply slide your finger into the sizer until you find a size that
            feels right. We recommend trying a half size up and half size down
            as well to find your precise fit. The right size should be snug
            enough so the plastic ring won&apos;t fall off but loose enough to
            slide over the knuckle.
          </p>
          <h3>More Ring Sizing Tips</h3>
          <ol>
            <li>
              Measure the inside of another ring that fits using a tape measure
              and our printable ring sizer.
            </li>
            <li>
              The ring should fit your finger comfortably: snug enough so it
              won&apos;t fall off, but loose enough to slide over your knuckle
              with relative ease.
            </li>
            <li>
              When the knuckle is bigger than the base of the finger, measure
              both places and pick a size in between the two.
            </li>
            <li>
              Measure your ring size at the end of the day when your fingers are
              warm. Finger size changes depending on the time of day and the
              weather, and your fingers are actually smaller in the early
              morning and in cold weather. Also, keep in mind that fingers on
              your dominant hand are usually larger.
            </li>
            <li>Measure 3 to 4 times for more accuracy</li>
          </ol>
        </div>
      </details>
      <details>
        <summary>DELIVERY &amp; RETURNS</summary>
        <div>
          <p>
            We&apos;re committed to making your entire experience a pleasant
            one, from shopping to shipping
          </p>
          <p>
            Every item we send comes in our signature Tree of Life packaging.
            Engagement rings arrive in a deluxe ring box within an elegant
            presentation box ready for your proposal.
          </p>
          <p>
            The presentation box also secures your appraisal certificate and
            diamond grading report. Loose diamonds are presented in a velvet
            lined diamond case that securely holds the stone.
          </p>
          <h3>Discreet Packaging +</h3>
          <p>Our shipping box won&apos;t give away what&apos;s inside</p>
          <h3>Secure and Convenient Pickup Option</h3>
          <p>+ Free Shipping</p>
          <h3>Returns Are Free</h3>
          <p>
            Our commitment to you does not end at delivery. We offer the
            following services to make your return experience as pleasant as
            possible:
          </p>
          <h3>30-Day Returns</h3>
          <p>
            Items may be returned or exchanged within 30 days from when they
            were shipped.
          </p>
          <h3>Free Shipping</h3>
          <p>
            You&apos;ll get a free return shipping label sent to your email for
            orders returned or exchanged within 30 days from when they were
            shipped.
          </p>
          <h3>Insured And Secure</h3>
          <p>
            Our free return label provides insurance coverage for your item.
          </p>
          <h3>Start Your Return</h3>
          <p>
            International customers will need to contact Customer Service to
            start your return.
          </p>
          <Link href="/contact">Contact</Link>
        </div>
      </details>
    </div>
  );
}

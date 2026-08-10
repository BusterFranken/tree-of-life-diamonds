import { DiamondCollection } from "@/components/diamond-collection";
export const metadata = { title: "Diamonds" };
export default function DiamondsPage() {
  return (
    <main className="collection-page">
      <div className="collection-copy">
        <h1>Diamonds</h1>
        <p>
          To ensure the integrity and ethical provenance of its diamonds, Tree
          of Life diamonds subjects its diamonds to rigorous certification
          processes from reputable third-party organizations such as the
          Gemological Institute of America (GIA) and Rapaport.
        </p>
      </div>
      <DiamondCollection />
    </main>
  );
}

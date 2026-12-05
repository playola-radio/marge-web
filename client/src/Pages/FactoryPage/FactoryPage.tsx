import FactoryHeader from "../../Components/FactoryHeader/FactoryHeader";
import FactoryOverview from "../../Components/FactoryOverview/FactoryOverview";
import { useFactorySnapshot } from "../../hooks/useFactorySnapshot";

export default function FactoryPage() {
  return (
    <div className="factory">
      <FactoryHeader />
      <main className="factory__body">
        <h1 className="wordmark factory__heading">Software Factory</h1>
        <FactoryOverview {...useFactorySnapshot()} />
      </main>
    </div>
  );
}

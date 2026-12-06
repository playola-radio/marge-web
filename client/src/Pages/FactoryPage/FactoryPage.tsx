import { Link } from "react-router-dom";
import FactoryHeader from "../../Components/FactoryHeader/FactoryHeader";
import FactoryOverview from "../../Components/FactoryOverview/FactoryOverview";
import { useFactorySnapshot } from "../../hooks/useFactorySnapshot";

export default function FactoryPage() {
  return (
    <div className="factory">
      <FactoryHeader />
      <main className="factory__body">
        <div className="factory__title">
          <h1 className="wordmark factory__heading">Software Factory</h1>
          <Link className="factory__history-link" to="/factory/history">
            History
          </Link>
          <Link className="factory__history-link" to="/factory/repos">
            Repos
          </Link>
        </div>
        <FactoryOverview {...useFactorySnapshot()} />
      </main>
    </div>
  );
}

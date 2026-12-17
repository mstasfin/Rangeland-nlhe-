import { useState } from 'react';
import { FiltersTab } from './FiltersTab';
import { BucketsTab, BlockersTab } from './AnalysisTabs';
import { EquityTab, RiverTab } from './EquityRiverTabs';
import { ModelTab } from './ModelTab';
import { CompareTab } from './CompareTab';

const TABS = [
  ['filters', 'Filters'], ['buckets', 'Buckets'], ['blockers', 'Blockers'], ['equity', 'Equity'], ['river', 'River'], ['model', 'Action model'], ['compare', 'Compare'],
] as const;

export function ToolsPanel() {
  const [tab, setTab] = useState<string>('buckets');
  return (
    <div className="col">
      <div className="tabs">{TABS.map(([k, l]) => <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'filters' && <FiltersTab />}
      {tab === 'buckets' && <BucketsTab />}
      {tab === 'blockers' && <BlockersTab />}
      {tab === 'equity' && <EquityTab />}
      {tab === 'river' && <RiverTab />}
      {tab === 'model' && <ModelTab />}
      {tab === 'compare' && <CompareTab />}
    </div>
  );
}

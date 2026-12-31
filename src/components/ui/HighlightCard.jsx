/** @import { ReactNode } from 'react' */

/** @param {{ label: ReactNode, value: ReactNode, subvalue?: ReactNode, accent: string }} props */
function HighlightCard({ label, value, subvalue, accent }) {
  return (
    <div className={`highlight-card ${accent}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      {subvalue ? <small>{subvalue}</small> : null}
    </div>
  );
}

export default HighlightCard;

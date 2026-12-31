import ToggleButton from './ToggleButton.jsx';

/** @param {{ detailed: boolean, onDetailedChange: (detailed: boolean) => void }} props */
function DetailedToggle({ detailed, onDetailedChange }) {
  return <ToggleButton label="Detailed" on={detailed} onChange={onDetailedChange} />;
}

export default DetailedToggle;

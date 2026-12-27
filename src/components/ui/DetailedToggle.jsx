import ToggleButton from './ToggleButton.jsx';

function DetailedToggle({ detailed, onDetailedChange }) {
  return <ToggleButton label="Detailed" on={detailed} onChange={onDetailedChange} />;
}

export default DetailedToggle;

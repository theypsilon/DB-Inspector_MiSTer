// A setting to turn on and off: its label, then Off and On, with the current one lit.
/** @param {{ label: string, on: boolean, onChange: (on: boolean) => void }} props */
function ToggleButton({ label, on, onChange }) {
  return (
    <button
      type="button"
      className="toggle-group toggle-group-button"
      aria-label={`${label} toggle`}
      aria-pressed={on}
      onClick={() => onChange(!on)}
    >
      <span className="toggle-label">{label}</span>
      <span className={!on ? 'toggle-chip active' : 'toggle-chip'}>
        Off
      </span>
      <span className={on ? 'toggle-chip active' : 'toggle-chip'}>
        On
      </span>
    </button>
  );
}

export default ToggleButton;

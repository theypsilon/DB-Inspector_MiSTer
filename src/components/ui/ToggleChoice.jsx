/**
 * A setting with several values: its label, then a button for each, with the current one lit. One that is
 * only on or off has a ToggleButton.
 * @template {string} T
 * @param {{ label: string, options: { value: T, label: string, hint: string }[], value: T, onChange: (value: T) => void }} props
 *   `hint`: a tooltip, for what an option's label cannot say
 */
function ToggleChoice({ label, options, value, onChange }) {
  return (
    <div className="toggle-group toggle-choice" role="group" aria-label={label}>
      <span className="toggle-label" aria-hidden="true">{label}</span>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? 'toggle-chip active' : 'toggle-chip'}
          aria-pressed={option.value === value}
          title={option.hint}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export default ToggleChoice;

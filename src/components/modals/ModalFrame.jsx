// `className` adds a class to the panel, for dialogs laid out differently, and `overlayProps` go on
// what covers the page behind it (the handlers of a dialog that takes drops).
/**
 * @param {{
 *   label: string,
 *   title: string,
 *   onClose: () => void,
 *   footer?: import('react').ReactNode,
 *   headerActions?: import('react').ReactNode,
 *   className?: string,
 *   overlayProps?: import('react').HTMLAttributes<HTMLDivElement>,
 *   children?: import('react').ReactNode,
 * }} props
 */
export default function ModalFrame({ label, title, onClose, footer, headerActions, className, overlayProps, children }) {
  return (
    <div
      className="modal-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      {...overlayProps}
    >
      <section
        className={className ? `modal-panel ${className}` : 'modal-panel'}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-header">
          <div>
            <p className="section-label">{label}</p>
            <div className="modal-title-row">
              <h2>{title}</h2>
              {headerActions ?? null}
            </div>
          </div>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-footer">{footer}</div> : null}
      </section>
    </div>
  );
}

// What the page shows while the databases it is to show are on their way.
/** @param {{ message: string }} props */
function LoadingPanel({ message }) {
  return (
    <section className="panel empty-screen loading-screen">
      <div className="loading-spinner" aria-hidden="true" />
      <p className="section-label">Loading</p>
      <h2>Database is being loaded</h2>
      <p>{message}</p>
    </section>
  );
}

export default LoadingPanel;

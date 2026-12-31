import MetadataList from './MetadataList.jsx';

/** @import { TextField } from '../../lib/database.js' */

/** @param {{ title: string, fields: TextField[] }} props */
function MetadataCard({ title, fields }) {
  return (
    <article className="metadata-card">
      <h3>{title}</h3>
      <MetadataList fields={fields} />
    </article>
  );
}

export default MetadataCard;

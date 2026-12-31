import { memo } from 'react';
import TreeSection from './TreeSection.jsx';

/** @import { TreeSectionProps } from './TreeSection.jsx' */

// The section's own label, title, list class and anchor are set here.
const FilesystemSection = memo(
  /** @param {Omit<TreeSectionProps, 'label' | 'title' | 'listClassName' | 'anchor'>} props */
  function FilesystemSection(props) {
  return (
    <TreeSection
      {...props}
      label="Content"
      title="Files and folders"
      listClassName="tree-root"
      anchor="files"
    />
  );
});

export default FilesystemSection;

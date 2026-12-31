/** @import { Tool } from '../../model/appModel.js' */

/** @type {{ name: Tool, label: string, href: string }[]} */
const TOOLS = [
  { name: 'inspect', label: 'Inspect', href: '#' },
  { name: 'compare', label: 'Compare', href: '#compare' },
];

/**
 * The switch between the page's tools, in its top corner: a link to each, with the one the page shows
 * lit. A click goes there within the page, which keeps what each tool holds; the links also open a
 * tool afresh in another tab.
 * @param {{ tool: Tool, onShow: (tool: Tool) => void }} props
 */
function ToolSwitch({ tool, onShow }) {
  return (
    <nav className="tool-switch" aria-label="Tools">
      {TOOLS.map(({ name, label, href }) => (
        <a
          key={name}
          href={href}
          aria-current={name === tool ? 'page' : undefined}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
              return;
            }

            event.preventDefault();
            if (name !== tool) {
              onShow(name);
            }
          }}
        >
          {label}
        </a>
      ))}
    </nav>
  );
}

export default ToolSwitch;

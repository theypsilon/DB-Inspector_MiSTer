/** Two arrows that meet, to compress, or that part, to expand. @param {{ expand?: boolean }} props */
export default function CompressIcon({ expand = false }) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={expand ? 'M4.5 5.5 8 2l3.5 3.5M4.5 10.5 8 14l3.5-3.5M8 2.5v11' : 'M4.5 2 8 5.5 11.5 2M4.5 14 8 10.5l3.5 3.5M2 8h12'} />
    </svg>
  );
}

const paths = {
  ask: "M12 9V8c0-1 2-1.3 2-3a2 2 0 0 0-4 0M12 9 3.2 15.800C2 16.7 2.5 18.5 4 18.500h16c1.5 0 2-1.8.800-2.700Z",
  fit: "M3 8h18v8H3zM7 8v3M11 8v4M15 8v3M19 8v4",
  closet: "M8 4 3 7l2 4 2-1v10h10V10l2 1 2-4-5-3c-1 2-7 2-8 0Z",
  saved: "M4 4h8l9 9-8 8-9-9ZM8.5 8.500h.01",
  past: "M12 7v5l3 2M4 12a8 8 0 1 0 3-6.200M4 4v4h4",
  photo: "M4 5h16v14H4zM4 16l4.500-4.500 4 4L15 13l5 5M9 9.200h.01",
  camera: "M4 7h4l2-3h4l2 3h4a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM16 13a4 4 0 1 0-8 0 4 4 0 1 0 8 0Z",
  people: "M13 8a4 4 0 1 0-8 0 4 4 0 1 0 8 0ZM2 20a7 7 0 0 1 14 0M16 4.4a4 4 0 0 1 0 7.2M17 14a7 7 0 0 1 5 6",
  folder: "M3 6h6l2 2h10v11H3z",
  send: "M12 19V5M6 11l6-6 6 6",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6",
  close: "M6 6l12 12M18 6 6 18",
  plus: "M12 5v14M5 12h14",
} as const;

export const Icon = ({ name, filled }: { name: keyof typeof paths; filled?: boolean }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
    {filled && name === "saved" && <circle cx="8.5" cy="8.5" r="1.3" fill="var(--white)" stroke="none" />}
  </svg>
);

/** The hook a card hangs from. */
export const Hook = () => (
  <svg className="hook" viewBox="0 0 24 34" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
    <path d="M12 33V19c0-3 6-4 6-10a6 6 0 0 0-12-1" />
  </svg>
);

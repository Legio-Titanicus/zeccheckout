// Banknote-style linework copied from web/components/Print.tsx
export function Rosette({ id }: { id: string }) {
  return (
    <svg
      className="rosette"
      aria-hidden="true"
      viewBox="-400 -400 800 800"
      fill="none"
    >
      <defs>
        <ellipse id={id} cx="118" cy="0" rx="250" ry="138" />
        <g id={id + "-sector"} stroke="currentColor" strokeWidth=".65">
          {Array.from({ length: 15 }, (_, i) => (
            <use key={i} href={"#" + id} transform={"rotate(" + i * 6 + ")"} />
          ))}
        </g>
        <g id={id + "-mesh"}>
          {[0, 90, 180, 270].map((a) => (
            <use key={a} href={"#" + id + "-sector"} transform={"rotate(" + a + ")"} />
          ))}
        </g>
      </defs>
      <use href={"#" + id + "-mesh"} />
      <use href={"#" + id + "-mesh"} transform="rotate(3)" />
      <circle
        r="378"
        stroke="currentColor"
        strokeDasharray="1 7"
        strokeWidth="5"
      />
    </svg>
  );
}

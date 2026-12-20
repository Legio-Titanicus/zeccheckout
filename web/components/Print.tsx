import { Check, Coffee } from "lucide-react";
import { brand } from "@/lib/brand";

// Banknote-style linework. Reuse one curve at different angles.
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

export function Printer() {
  return (
    <div className="press" aria-label="Example receipt from Alma Coffee">
      <div className="housing">
        <div className="cap">
          <b>{brand.name}</b>
          <div className="vents" />
          <i />
        </div>
        <div className="slot" />
      </div>
      <div className="chute">
        <div className="ticket">
          <div className="t-brand">
            <Coffee /> Alma Coffee
          </div>
          <div className="t-meta">
            <span>#AC-2048</span>
            <span>Example</span>
          </div>
          <div className="t-lines">
            <div>
              2 × Flat white<span>3,500</span>
            </div>
            <div>
              1 × House blend<span>9,000</span>
            </div>
          </div>
          <div className="t-total">
            12,500 <span>KZT</span>
          </div>
          <div className="t-zec">0.08500000 ZEC</div>
          <div className="t-stamp">
            <Check />
            Paid
          </div>
          <div className="bars" />
        </div>
      </div>
    </div>
  );
}

export function Mint() {
  return (
    <div className="mint" aria-hidden="true">
      <div className="token">
        {Array.from({ length: 9 }, (_, i) => (
          <i
            key={i}
            style={{ transform: "translateZ(" + (i - 4) * 1.4 + "em)" }}
          />
        ))}
        {["obverse", "reverse"].map((face) => (
          <div className={face} key={face}>
            <svg viewBox="-50 -50 100 100" fill="none">
              <defs>
                <linearGradient id={face} x1="0" y1="0" x2=".9" y2="1">
                  {[
                    "#71404b",
                    "#fff9e9",
                    "#bd7c77",
                    "#ffdfc7",
                    "#8f4e56",
                    "#ffebce",
                    "#693241",
                  ].map((color, i) => (
                    <stop key={color} offset={i / 6} stopColor={color} />
                  ))}
                </linearGradient>
                <path
                  id={face + "-z"}
                  d="M-19-23H-5V-31H5V-23H19V-14L-6 13H19V23H5V31H-5V23H-19V14L6-13H-19Z"
                />
              </defs>
              <circle r="47" stroke="#fff2e1" strokeWidth="1" />
              <circle
                r="43"
                stroke="#7a3a47"
                strokeDasharray=".85 2.15"
                strokeWidth="4"
              />
              <circle r="39" stroke="#6e3542" strokeWidth=".8" />
              <circle r="38" stroke="#fff0d2" strokeWidth=".65" />
              <use
                href={"#" + face + "-z"}
                transform="translate(0 2)"
                stroke="#4a212b"
                strokeWidth="1.8"
                fill="#86444b"
              />
              <use
                href={"#" + face + "-z"}
                stroke="#ffeedb"
                strokeWidth="1"
                fill={"url(#" + face + ")"}
              />
            </svg>
          </div>
        ))}
      </div>
    </div>
  );
}

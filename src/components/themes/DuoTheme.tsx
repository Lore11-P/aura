import { useRef } from 'react';
import { useAudioCssVars } from '../../hooks';
import { useSettings } from '../../state/settings';
import { EmberTheme } from './EmberTheme';
import { NebulaTheme } from './NebulaTheme';

const EXT_ROWS: string[][] = [
  ['esc', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=', 'del'],
  ['tab', 'Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', '[', ']', '\\'],
  ['caps', 'A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', ';', "'", '', 'enter'],
  ['shift', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', ',', '.', '/', '', '', 'shift'],
];

export function DuoTheme() {
  const rootRef = useRef<HTMLDivElement>(null);
  const motion = useSettings().motion;
  useAudioCssVars(rootRef);

  return (
    <div className="theme duo" ref={rootRef}>
      <div className="duo-room">
        <div className="duo-wall-light" />
        <div className="duo-curtain" />
        <div className="duo-poster">
          <div className="duo-poster-art" />
        </div>

        <div
          className={`duo-camera ${motion < 0.08 ? 'still' : ''}`}
          style={{ animationDuration: `${18 / Math.max(0.3, motion)}s` }}
        >
          {/* wall + desk */}
          <div className="duo-desk">
            <div className="duo-desk-reflect duo-desk-reflect-purple" />
            <div className="duo-desk-reflect duo-desk-reflect-orange" />
          </div>

          {/* external monitor – NEBULA */}
          <div className="duo-monitor">
            <div className="duo-monitor-bezel">
              <div className="duo-monitor-screen">
                <NebulaTheme embedded />
              </div>
              <div className="duo-monitor-chin" />
            </div>
            <div className="duo-monitor-neck" />
            <div className="duo-monitor-base" />
          </div>

          {/* external slim keyboard */}
          <div className="duo-extkb" aria-hidden="true">
            <div className="duo-extkb-inner">
              {EXT_ROWS.map((row, r) => (
                <div className="duo-extkb-row" key={r}>
                  {row.map((k, i) => (
                    <span key={i} className={`duo-extkb-key ${k === '' ? 'ghost' : ''}`}>
                      {k.length === 1 ? k : ''}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>

          {/* laptop – EMBER */}
          <div className="duo-laptop">
            <div className="duo-laptop-lid">
              <div className="duo-laptop-screen">
                <EmberTheme embedded />
              </div>
              <div className="duo-laptop-notch" />
            </div>
            <div className="duo-laptop-deck">
              <div className="duo-laptop-keys" />
              <div className="duo-laptop-trackpad" />
            </div>
          </div>

          {/* small props */}
          <div className="duo-mouse" />
          <div className="duo-cable" />
        </div>

        <div className="duo-vignette" />
        <div className="duo-sign">
          DUO <span>· ONE SONG, TWO SCREENS</span>
        </div>
      </div>
    </div>
  );
}

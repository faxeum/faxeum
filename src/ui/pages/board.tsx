import type { ReactNode } from 'react';
import BOARD from '../../data/board.json';
import { installMeter, primeAssets } from '../../engine';
import { LINKS, mount } from '../shell';
import { day } from '../watch/time';

// Installed before anything else runs, so every later request is seen.
const meter = installMeter();
const ready = primeAssets(document);

interface Item {
  title: string;
  text: string;
  token?: boolean;
}
interface LiveItem extends Item {
  href: string | null;
  where?: string;
  test: string;
  version: string;
  date: string;
}
interface NotDoing {
  title: string;
  why: string;
}
interface Release {
  version: string;
  title: string;
  date: string;
  items: { tag: string; text: string }[];
}

const board = BOARD as {
  updated: string;
  live: LiveItem[];
  soon: Item[];
  planned: Item[];
  notDoing: NotDoing[];
  changelog: Release[];
};

const repo = (path: string) => `${LINKS.github}/blob/main/${path}`;
// Soon and Planned share one queue: their numbers run on from one column into the next.
const number = (index: number) => String(index + 1).padStart(2, '0');

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="ext" href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

function Column({
  id,
  name,
  note,
  count,
  children,
}: {
  id: string;
  name: string;
  note: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section className={`col col-${id}`} data-testid="board-column" aria-labelledby={`col-${id}`}>
      <header className="col-head">
        <h2 id={`col-${id}`}>{name}</h2>
        <span className="col-n">{count}</span>
        <p className="col-note">{note}</p>
      </header>
      <ol className="col-list">{children}</ol>
    </section>
  );
}

function Queued({ item, index }: { item: Item; index: number }) {
  return (
    <li className="item" data-testid="board-item">
      <h3 className="item-title item-numbered">
        <span className="item-n">{number(index)}</span>
        <span>
          {item.title}
          {item.token && <span className="token">Uses $FAX</span>}
        </span>
      </h3>
      <p className="item-text">{item.text}</p>
    </li>
  );
}

function Board() {
  const counts: [string, number][] = [
    ['Live', board.live.length],
    ['Soon', board.soon.length],
    ['Planned', board.planned.length],
    ['Not doing', board.notDoing.length],
  ];
  return (
    <main className="page board">
      <header className="board-top">
        <div className="board-intro">
          <p className="kicker">Board</p>
          <h1 className="h1">
            What is live, what is <em>next</em>.
          </h1>
          <p className="lede">
            Everything Faxeum does today, what ships next, and what it will never do. The page is drawn from
            one file in the repo, so every change to it is on the record.
          </p>
        </div>
        <div className="board-side">
          <dl className="board-counts">
            {counts.map(([name, count]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{count}</dd>
              </div>
            ))}
          </dl>
          <p className="board-rule">
            <b>An item moves to Live only when its test passes on this site.</b> Each Live item links to its
            test, so you can read what it checks.
          </p>
          <p className="board-updated">
            Updated {day(board.updated)} · <Ext href={repo('src/data/board.json')}>board.json</Ext>
          </p>
        </div>
      </header>

      <div className="board-cols">
        <Column id="live" name="Live" note="Working on this site today." count={board.live.length}>
          {board.live.map((item) => (
            <li className="item item-live" data-testid="board-item" key={item.title}>
              <p className="item-meta">
                <span className="dot" />
                <span>
                  {item.version} · {day(item.date)}
                </span>
              </p>
              <h3 className="item-title">{item.title}</h3>
              <p className="item-text">{item.text}</p>
              <p className="item-links">
                {item.href ? (
                  <a className="item-open" href={item.href}>
                    Open it
                  </a>
                ) : (
                  <span className="muted">{item.where}</span>
                )}
                <Ext href={repo(item.test)}>Its test</Ext>
              </p>
            </li>
          ))}
        </Column>

        <Column id="soon" name="Soon" note="Next in line, in this order." count={board.soon.length}>
          {board.soon.map((item, index) => (
            <Queued item={item} index={index} key={item.title} />
          ))}
        </Column>

        <Column id="planned" name="Planned" note="After those, in this order." count={board.planned.length}>
          {board.planned.map((item, index) => (
            <Queued item={item} index={board.soon.length + index} key={item.title} />
          ))}
        </Column>

        <Column id="no" name="Not doing" note="Never, and why." count={board.notDoing.length}>
          {board.notDoing.map((item) => (
            <li className="item item-no" data-testid="board-item" key={item.title}>
              <h3 className="item-title">{item.title}</h3>
              <p className="item-text">{item.why}</p>
            </li>
          ))}
        </Column>
      </div>

      <section
        className="section changelog"
        id="changelog"
        aria-labelledby="changelog-title"
        data-testid="changelog"
      >
        <header className="changelog-head">
          <p className="kicker">Changelog</p>
          <h2 className="h2" id="changelog-title">
            What shipped, <em>when</em>.
          </h2>
          <p className="lede">Every release, newest first, dated in UTC.</p>
        </header>
        <ol className="releases">
          {board.changelog.map((release) => (
            <li className="release" key={release.version}>
              <div className="release-head">
                <span className="release-v">{release.version}</span>
                <h3 className="h3">{release.title}</h3>
                <time dateTime={release.date}>{day(release.date)}</time>
              </div>
              <ul className="release-items">
                {release.items.map((item) => (
                  <li key={item.text}>
                    <span className="tag">{item.tag}</span>
                    <span>{item.text}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}

mount('board', { meter, scanner: null, ready }, <Board />);

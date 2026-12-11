import { installMeter, primeAssets } from '../../engine';
import { MORE_TOOLS, mount } from '../shell';

// Cloudflare Pages serves this for any address that has no page.
const meter = installMeter();
const ready = primeAssets(document);

const TOOLS = [
  { href: '/audit/', title: 'Audit', text: 'See what ChatGPT, Claude, Gemini and Meta AI keep about you.' },
  { href: '/keys/', title: 'Key finder', text: 'Find the seed phrases and keys you pasted into chats.' },
  { href: '/watch/', title: 'Policy watch', text: "What 10 AI apps' own terms say, checked every day." },
  { href: '/board/', title: 'Board', text: 'What is live and what is next.' },
  ...MORE_TOOLS,
];

mount(
  'lost',
  { meter, scanner: null, ready },
  <main className="page lost">
    <header className="page-head">
      <p className="kicker">404</p>
      <h1 className="h1">
        Nothing <em>on file</em> here.
      </h1>
      <p className="lede">This address has no page. Every tool is one click away.</p>
    </header>
    <ul className="lost-tools">
      {TOOLS.map((tool) => (
        <li key={tool.href}>
          <a href={tool.href}>
            <b className="h3">{tool.title}</b>
            <span>{tool.text}</span>
          </a>
        </li>
      ))}
    </ul>
  </main>,
);

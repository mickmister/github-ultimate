import Image from 'next/image';
import type { GalleryModel } from './Gallery.hooks';

export function GalleryView({ model: m }: { model: GalleryModel }) {
  return <main className="mx-auto flex max-w-6xl flex-col gap-4 p-4" aria-label="Screenshot summaries">
    <h1>Private Storybook screenshot summaries</h1>
    <p>Browser viewport captures, not native-device evidence. Interactive Storybook links follow moving branch deployments.</p>
    <p role="status">{m.status}</p>{m.error && <p role="alert">{m.error}</p>}
    <label>Private destination<select value={m.connectionId} onChange={e => m.chooseConnection(e.target.value)}><option value="">Choose authorized S3 connection</option>{m.records.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <label>Storybook<select value={m.book} onChange={e => m.chooseBook(e.target.value)}><option value="root">Root</option><option value="pi-web">Pi Web</option></select></label>
    <button onClick={m.refresh}>Refresh latest</button><p>{m.scope}</p>
    <p>Current branch head: {m.head || 'not checked for immutable history'} {m.selected && m.head && m.head !== 'unavailable' && (m.head === m.selected.source ? '— matches captured source' : '— stale: latest published source differs from current head')}</p>
    <nav aria-label="Recent batches"><ul>{m.batches.map(b => <li key={b.publication}><button onClick={() => m.chooseBatch(b)}>{b.source.slice(0, 12)} · {b.storybook} · {b.status} · {b.capturedAt} · run {b.runNumber}/{b.attempt}</button></li>)}</ul><button disabled={!m.token} onClick={m.next}>Next history page</button></nav>
    {m.selected && <section aria-label="Selected batch" className="flex flex-col gap-3">
      <h2>{m.selected.status} · {m.selected.publication}</h2>
      <p>Source <a href={`https://github.com/${m.selected.repository}/commit/${m.selected.source}`}>{m.selected.source}</a> · {m.selected.sourceTime}</p>
      <p>Captured {m.selected.capturedAt} · Published {m.selected.publishedAt} · <a href={m.selected.actionsURL}>Actions run</a></p>
      <a href={m.selected.batchURL}>Immutable batch link</a><button onClick={() => void m.copy(m.selected!.batchURL)}>Copy batch URL</button><button onClick={() => void m.download()}>Download Markdown</button>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label>Story<input type="search" value={m.filter.story} onChange={e => m.setFilter({ ...m.filter, story: e.target.value })} /></label>
        {(['size', 'orientation', 'theme', 'status'] as const).map(field => <label key={field}>{field}<select aria-label={field} value={m.filter[field]} onChange={e => m.setFilter({ ...m.filter, [field]: e.target.value })}><option value="">All</option>{[...new Set(m.selected!.captures.map(c => c[field]))].map(value => <option key={value} value={value}>{value}</option>)}</select></label>)}
      </div>
      <p>{m.captures.length} matching captures. Images load only on request, one verified private image at a time.</p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">{m.captures.map(c => <article key={c.index} className="flex min-w-0 flex-col gap-2 rounded border p-3">
        <h3>{c.title} / {c.name}</h3><p>{c.size} {c.width}×{c.height} · {c.orientation} · {c.theme} · {c.status}</p>
        {c.error && <pre className="whitespace-pre-wrap">{c.error}</pre>}
        <a href={c.storyURL}>Immutable story link</a><button onClick={() => void m.copy(c.storyURL)}>Copy story URL</button>
        <a href={c.url}>Capture link</a><button onClick={() => void m.copy(c.url)}>Copy capture URL</button>
        <a href={c.manager}>Moving manager</a><a href={c.canvas}>Moving canvas</a>
        {c.image && <button onClick={() => m.setActive(c.index)}>Load verified image</button>}
        {m.active === c.index && <div>{m.imageError && <p role="alert">{m.imageError}</p>}{!m.image && !m.imageError && <p>Loading verified bytes…</p>}{m.image && <><a href={m.image} target="_blank" rel="noreferrer">Open full image</a>{/* Private verified Blob, not an image proxy or remote URL. */}<Image unoptimized width={c.width} height={c.height} src={m.image} alt={`${c.story} ${c.size} ${c.theme}`} loading="lazy" className="h-auto max-w-full" /></>}</div>}
      </article>)}</div>
    </section>}
  </main>;
}

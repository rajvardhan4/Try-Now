'use client';
import Script from 'next/script';
import { useState } from 'react';
import { PRODUCTS, TYPES } from './products';

const inr = n => '₹' + n.toLocaleString('en-IN');

function openMirror(garments, index) {
  if (!window.MirrorUI) return alert('The mirror is still loading, please try again in a second.');
  window.MirrorUI.open({ garments, index, hdUrl: '/api/hd' });
}

export default function Home() {
  const [gender, setGender] = useState('all');
  const [type, setType] = useState('all');
  const [own, setOwn] = useState(null);
  const [cat, setCat] = useState('tops');
  const [drag, setDrag] = useState(false);
  const list = PRODUCTS.filter(p => (gender === 'all' || p.gender === gender) && (type === 'all' || p.category === type));

  function take(f) {
    if (!f || !f.type.startsWith('image/')) return alert('Please choose an image file (JPG, PNG or WebP).');
    if (f.size > 8 * 1024 * 1024) return alert('The photo must be smaller than 8 MB.');
    if (own) URL.revokeObjectURL(own.img);
    setOwn({ name: f.name.slice(0, 20), img: URL.createObjectURL(f) });
  }

  const Chips = ({ value, set, opts }) => (
    <div className="chips">
      {opts.map(([k, t]) => <button key={k} className={value === k ? 'on' : ''} onClick={() => set(k)}>{t}</button>)}
    </div>
  );

  return (
    <>
      <Script src="/mirror.js" strategy="afterInteractive" />
      <nav className="nav">
        <b>Try Now</b>
        <div><a href="#shop">Shop</a><a href="#try-anything">Try anything</a></div>
      </nav>

      <header className="hero">
        <span className="pill">Live virtual try-on</span>
        <h1>See it on you before you buy it</h1>
        <p>Turn on your camera and watch clothes appear on you in real time. Like the look? Create an HD photo in one click.</p>
        <a className="btn big" href="#shop">Start trying on</a>
        <ul className="steps">
          <li><b>1</b> Pick an outfit</li>
          <li><b>2</b> Allow your camera</li>
          <li><b>3</b> Stand back so your shoulders and hips are visible</li>
        </ul>
      </header>

      <main id="shop">
        <div className="bar">
          <Chips value={gender} set={setGender} opts={[['all', 'All'], ['men', 'Men'], ['women', 'Women']]} />
          <Chips value={type} set={setType} opts={[['all', 'All types'], ...Object.entries(TYPES)]} />
        </div>
        <p className="count">{list.length} items</p>
        <div className="grid">
          {list.map((p, i) => (
            <article className="card" key={p.id}>
              <div className="ph"><img src={p.img} alt={p.name} loading="lazy" /></div>
              <div className="info">
                <small>{p.gender === 'men' ? 'Men' : 'Women'} · {TYPES[p.category]}</small>
                <h3>{p.name}</h3>
                <p>{inr(p.price)}</p>
              </div>
              <button className="btn" onClick={() => openMirror(list, i)}>Try it on</button>
            </article>
          ))}
        </div>

        <section className="own" id="try-anything">
          <h2>Try anything</h2>
          <p>Upload a photo of any garment from any store. Photos with a plain white background work best.</p>
          <label className={'drop' + (drag ? ' over' : '')}
            onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
            onDrop={e => { e.preventDefault(); setDrag(false); take(e.dataTransfer.files[0]); }}>
            <input type="file" accept="image/*" hidden onChange={e => take(e.target.files[0])} />
            {own ? <img src={own.img} alt="Your garment" /> : <span>Drag and drop a garment photo here, or click to choose one</span>}
          </label>
          <div className="row">
            <select value={cat} onChange={e => setCat(e.target.value)}>
              <option value="tops">Topwear (shirt, tee, jacket)</option>
              <option value="bottoms">Bottomwear (jeans, trousers, skirt)</option>
              <option value="one-pieces">Full length (dress, kurta)</option>
            </select>
            <button className="btn" disabled={!own} onClick={() => openMirror([{ ...own, category: cat }], 0)}>Try it on</button>
          </div>
        </section>
      </main>

      <footer>The live mirror runs entirely on your device. A photo is only sent to our server when you click &quot;Create HD photo&quot;, and it is never stored.</footer>
    </>
  );
}

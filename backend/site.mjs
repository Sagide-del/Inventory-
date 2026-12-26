// Public website: catalogue data and the markup shared by every public page.
// Pages in frontend/ contain <!--header-->, <!--footer--> and <!--catalogue--> placeholders.

export const contact = {
  phone:'0716 548 182', tel:'+254716548182', whatsapp:'254716548182',
  email:'medistratherapeuticsltd@gmail.com', location:'Kenya', hours:'Monday to Friday, 8:00 am to 5:00 pm'
};

export const categories = ['Wound care','Diagnostics','Prosthetics','Orthopaedics'];

const myoelectric = sizes => ({Fingers:'Three or five',Sizes:sizes,Grip:'30–35 N',Battery:'7.4 V, 750 mAh',Material:'Aluminium or carbon fibre'});

// Products with a photo are shown as cards; the rest are listed under "Also available" in their category.
export const products = [
  {category:'Wound care',name:'VAC wound therapy system',image:'vac-pump',text:'Negative-pressure wound therapy pump, supplied with foam dressings, tubing and canisters.'},
  {category:'Wound care',name:'Granufoam',text:'Foam dressing for VAC therapy'},
  {category:'Wound care',name:'VAC canister',text:'Fluid collection for the VAC pump'},
  {category:'Wound care',name:'Inadine',text:'Povidone-iodine dressing'},
  {category:'Wound care',name:'Actisorb',text:'Activated charcoal dressing'},
  {category:'Wound care',name:'Primapore',text:'Adhesive dressing with absorbent pad'},
  {category:'Wound care',name:'Skin substitute',text:'For advanced wound care'},
  {category:'Wound care',name:'Compression dressing',text:'2 layer or 4 layer'},
  {category:'Wound care',name:'Crape bandage',text:'4 inch or 6 inch'},

  {category:'Diagnostics',name:'SonoScape portable ultrasound',image:'sonoscape',text:'Portable scanner with colour Doppler display and carry handle.'},
  {category:'Diagnostics',name:'Mindray portable colour Doppler',image:'mindray-doppler',text:'Laptop-style colour Doppler ultrasound, supplied with probes.'},
  {category:'Diagnostics',name:'Ultrasound diagnostic system',image:'ultrasound-system',text:'Laptop-style ultrasound with probe. Tell us the examinations you do and we will advise on probes.'},
  {category:'Diagnostics',name:'Mobile X-ray system',image:'mobile-xray',text:'X-ray unit on a wheeled stand, with flat-panel detector and laptop.'},
  {category:'Diagnostics',name:'Portable ultrasound with trolley',text:'With carry handle and keypad'},

  {category:'Prosthetics',name:'Myoelectric hand, wrist disarticulation',image:'myo-wrist',text:'One-motion hand system.',specs:myoelectric('S, M')},
  {category:'Prosthetics',name:'Myoelectric hand, forearm',image:'myo-forearm',text:'One-motion hand system.',specs:myoelectric('S, M, L')},
  {category:'Prosthetics',name:'Myoelectric arm, elbow disarticulation',image:'myo-elbow',text:'Two-motion arm and hand system.',specs:myoelectric('S, M, L')},
  {category:'Prosthetics',name:'Myoelectric arm, above elbow',image:'myo-above-elbow',text:'Two-motion arm and hand system.',specs:myoelectric('S, M, L')},
  {category:'Prosthetics',name:'Bearing lock knee joint',image:'bearing-knee-joint',text:'Locking knee joint for above-knee prostheses.'},
  {category:'Prosthetics',name:'Four-bar knee joint for children',image:'child-knee-joint',text:'Aluminium four-bar knee in a child size.'},
  {category:'Prosthetics',name:'SACH foot',image:'sach-foot',text:'Prosthetic foot with cushioned heel. Tell us the side and size.'},
  {category:'Prosthetics',name:'Prosthetic foot, 21 cm',image:'yellow-foot',text:'Yellow finish, in right and left.'},
  {category:'Prosthetics',name:'Female three jaws',image:'female-three-jaws',text:'Three-arm socket connector, in adult and child sizes.'},
  {category:'Prosthetics',name:'Male four jaws plate',image:'male-four-jaws',text:'Four-arm socket plate with male pyramid.'},
  {category:'Prosthetics',name:'Lock tube adapter',image:'lock-tube-adapter',text:'Clamps the tube to the component above or below it.'},
  {category:'Prosthetics',name:'Aluminium tube adapter',image:'tube-adapter',text:'Tube with built-in adapter, 200 mm or 400 mm.'},
  {category:'Prosthetics',name:'Integrated tube for children',image:'child-tube',text:'Tube with built-in adapter in a child size.'},
  {category:'Prosthetics',name:'Foot adaptor',image:'foot-adaptor',text:'Bolts the foot to the tube, in adult and child sizes.'},

  {category:'Orthopaedics',name:'Orthopaedic casting tape',image:'casting-tape',text:'Lightweight casting and immobilisation tape. Tell us the width you need.'},
  {category:'Orthopaedics',name:'Dynacast',text:'Synthetic casting tape'}
];

const escape = value => String(value).replace(/[&<>"]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[char]));
const slug = value => value.toLowerCase().replace(/[^a-z]+/g,'-');
const whatsapp = `https://wa.me/${contact.whatsapp}?text=${encodeURIComponent('Hello Medistra Therapeutics, I would like to enquire about ')}`;

const card = ({name,image,text,specs}) => `<li class="card">
  <img src="/products/${image}.webp" alt="${escape(name)}" width="480" height="480" loading="lazy">
  <h4>${escape(name)}</h4>
  <p>${escape(text)}</p>
  ${specs ? `<details><summary>Specifications</summary><dl>${Object.entries(specs).map(([key,value])=>`<div><dt>${key}</dt><dd>${value}</dd></div>`).join('')}</dl></details>` : ''}
  <a class="button outline" href="/#contact" data-quote="${escape(name)}">Request quote<span class="sr"> for ${escape(name)}</span></a>
</li>`;

const row = ({name,text}) => `<li><div><strong>${escape(name)}</strong><span>${escape(text)}</span></div><a href="/#contact" data-quote="${escape(name)}">Request quote<span class="sr"> for ${escape(name)}</span></a></li>`;

function catalogue() {
  return categories.map(category=>{
    const items = products.filter(product=>product.category === category);
    const pictured = items.filter(product=>product.image);
    const listed = items.filter(product=>!product.image);
    return `<section class="group${pictured.length === 1 ? ' solo' : ''}" id="${slug(category)}" data-category="${category}" aria-labelledby="${slug(category)}-title">
  <h3 id="${slug(category)}-title">${category}</h3>
  <ul class="cards">${pictured.map(card).join('')}</ul>
  ${listed.length ? `<div class="also"><h4>${category === 'Wound care' ? 'Dressings and consumables' : 'Also available'}</h4><ul class="rows">${listed.map(row).join('')}</ul></div>` : ''}
</section>`;
  }).join('\n');
}

const header = `<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap">
  <a class="brand" href="/"><img src="/logo-mark.png" alt="" width="44" height="44"><span>Medistra <span>Therapeutics</span></span></a>
  <button class="menu" type="button" aria-expanded="false" aria-controls="site-nav">Menu</button>
  <nav id="site-nav" aria-label="Main">
    <a href="/#products">Products</a><a href="/#home-care">Home care</a><a href="/#about">About</a><a href="/blog">Guides</a><a href="/#contact">Contact</a>
  </nav>
  <a class="call" href="tel:${contact.tel}">${contact.phone}</a>
  <a class="button" href="/#contact" data-quote="">Request a quote</a>
</div></header>`;

const footer = `<footer class="foot"><div class="wrap">
  <div><p class="brand"><img src="/logo-mark.png" alt="" width="44" height="44"><span>Medistra <span>Therapeutics</span> Ltd</span></p>
    <p>Wound care, medical equipment, prosthetics and home-based care in Kenya.</p></div>
  <nav aria-label="Footer"><a href="/#products">Products</a><a href="/#home-care">Home care</a><a href="/#about">About</a><a href="/blog">Guides</a><a href="/privacy">Privacy</a><a href="/staff" rel="nofollow">Staff sign in</a></nav>
  <address><a href="tel:${contact.tel}">${contact.phone}</a><a href="${whatsapp}">WhatsApp</a><a href="mailto:${contact.email}">${contact.email}</a><span>${contact.hours}</span><span>${contact.location}</span></address>
  <small>© ${new Date().getFullYear()} Medistra Therapeutics Ltd</small>
</div></footer>
<div class="dock"><a class="button outline" href="tel:${contact.tel}">Call</a><a class="button" href="${whatsapp}">WhatsApp</a></div>
<script src="/site.js" defer></script>`;

const options = categories.map(category=>`<optgroup label="${category}">${products.filter(product=>product.category === category).map(({name})=>`<option>${escape(name)}</option>`).join('')}</optgroup>`).join('');

const parts = {header,footer,catalogue:catalogue(),options,whatsapp,
  filters:categories.map(category=>`<button type="button" data-filter="${category}" aria-pressed="false">${category}</button>`).join(''),...contact};

export const renderPage = html => html.replace(/<!--(\w+)-->|\{\{(\w+)\}\}/g,(match,block,value)=>parts[block || value] ?? match);

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { SITE, PAGES } from "./content";
import hero1 from "/src/assets/hero_1.jpeg";
import hero2 from "/src/assets/hero_2.jpeg";
import hero3 from "/src/assets/hero_3.jpeg";
import image1 from "/src/assets/image_1.jpeg";
import image2 from "/src/assets/image_2.jpeg";

/* ===== EDIT HERE. Other photos are Unsplash placeholders: use real ones, e.g. "/photos/gate.jpg" ===== */
const img = (id, w = 900) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=${w}&q=70`;

/* One heading and line for each photo */
const SLIDES = [
  { src: hero1, title: "Welcome to Junda High School", text: "A mixed secondary school in Shanzu, Mombasa, where boys and girls learn and grow together." },
  { src: hero2, title: "Every question moves you forward", text: "Attend, take part and revise early. That is how we Strive to Excel." },
  { src: hero3, title: "Practical science learning", text: "Curiosity, teamwork and careful practice in the laboratory." },
];

/* Home page rows, in order: Academics, then Discipline */
const ROW_PHOTOS = [image1, image2];

/* These sections stay hidden until you add real information */
const PATHWAYS = []; // { name: "STEM", subjects: "Biology, Chemistry, Physics" }
const HISTORY = []; // { year: "2005", text: "What happened that year" }
const FACTS = []; // { value: "000", label: "Students" }
/* SAMPLES ONLY. Replace with real, approved quotes and set sample to false.
   Set SHOW_TESTIMONIALS to false to hide the section.
   Put photos in public/photos/. Initials show if a photo is missing. */
const SHOW_TESTIMONIALS = true;
const TESTIMONIALS = [
  {
    sample: true,
    name: "Mary Wanjiru",
    role: "Parent",
    photo: "/photos/mary.jpg",
    quote: "Junda High School has played an important role in shaping my child's academic journey. The teachers are committed, supportive and dedicated to ensuring every student receives quality education. I am happy with the discipline and values the school instills in its students."
  },
  {
    sample: true,
    name: "Kevin Mwangi",
    role: "Student",
    photo: "/photos/kevin.jpg",
    quote: "Life at Junda High School is exciting and rewarding. I enjoy the supportive teachers, engaging lessons and opportunities to participate in sports and extracurricular activities. The school encourages us to work hard and believe in our abilities."
  },
  {
    sample: true,
    name: "Faith Achieng",
    role: "Alumni",
    photo: "/photos/faith.jpg",
    quote: "Studying at Junda High School helped me develop discipline, confidence and a strong academic foundation. The knowledge and life skills I gained continue to guide me in my personal and professional journey."
  },
];

const ROLE_ICONS = {
  Parent: "bi-people-fill",
  Student: "bi-mortarboard-fill",
  Alumni: "bi-trophy-fill",
};

const VALUES = [
  ["bi-hand-thumbs-up-fill", "Respect"],
  ["bi-shield-fill-check", "Honesty"],
  ["bi-book-half", "Hard work"],
  ["bi-people-fill", "Teamwork"],
];

/* Real routes use <Link>, "#section" scrolls, "#" is a dead link */
function A({ to, children, ...rest }) {
  if (to.startsWith("/")) return <Link to={to} {...rest}>{children}</Link>;
  return (
    <a href={to} onClick={to === "#" ? (e) => e.preventDefault() : undefined} {...rest}>
      {children}
    </a>
  );
}

function Header({ path }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);

  return (
    <>
      <div className="pub-topbar">
        <div className="pub-wrap">
          <div className="pub-topbar__left">
            {SITE.email && <span><i className="bi bi-envelope" /> {SITE.email}</span>}
            <span><i className="bi bi-geo-alt" /> {SITE.location}</span>
          </div>
          <span className="pub-topbar__right">
            <Link to="/login">Student and parent portal</Link>
          </span>
        </div>
      </div>

      <header className="pub-header">
        <div className="pub-wrap">
          <Link to="/" className="pub-brand">
            <img src="/junda_high_logo.png" alt="" />
            <span>{SITE.name}</span>
          </Link>
          <button className="pub-toggle" onClick={() => setOpen(!open)} aria-label="Menu" aria-expanded={open}>
            <i className={`bi ${open ? "bi-x-lg" : "bi-list"}`} />
          </button>
          <div className={`pub-menu ${open ? "is-open" : ""}`}>
            <nav>
              {PAGES.map((p) => (
                <Link key={p.path} to={p.path} className={p.path === path ? "is-active" : ""}>{p.nav}</Link>
              ))}
              <A to="#">News</A>
              <A to="#">Gallery</A>
            </nav>
            <Link to="/login" className="pub-btn">Login</Link>
          </div>
        </div>
      </header>
    </>
  );
}

function Slider() {
  const [i, setI] = useState(0);
  const go = (n) => setI((n + SLIDES.length) % SLIDES.length);
  useEffect(() => {
    const t = setTimeout(() => go(i + 1), 6000);
    return () => clearTimeout(t);
  }, [i]);

  return (
    <section className="pub-hero">
      {SLIDES.map((slide, n) => (
        <div key={slide.src} className={`pub-slide ${n === i ? "is-on" : ""}`} style={{ backgroundImage: `url(${slide.src})` }} />
      ))}
      <div className="pub-wrap pub-hero__text">
        <h1>{SLIDES[i].title}</h1>
        <p>{SLIDES[i].text}</p>
        <div className="pub-actions">
          <Link to="/login" className="pub-btn">Students Portal <i className="bi bi-arrow-right" aria-hidden="true" /></Link>
        </div>
      </div>
      <button className="pub-arrow pub-arrow--prev" onClick={() => go(i - 1)} aria-label="Previous photo"><i className="bi bi-chevron-left" /></button>
      <button className="pub-arrow pub-arrow--next" onClick={() => go(i + 1)} aria-label="Next photo"><i className="bi bi-chevron-right" /></button>
      <div className="pub-dots">
        {SLIDES.map((slide, n) => (
          <button key={slide.src} className={n === i ? "is-on" : ""} onClick={() => go(n)} aria-label={`Photo ${n + 1}`} />
        ))}
      </div>
    </section>
  );
}

/* Shows the photo, or the person's initials if there is no photo yet */
function Avatar({ src, name }) {
  const [failed, setFailed] = useState(false);
  if (src && !failed) {
    return <img className="pub-card__photo" src={src} alt={name} onError={() => setFailed(true)} />;
  }
  return (
    <span className="pub-card__photo" aria-hidden="true">
      {name.split(" ").map((word) => word[0]).join("")}
    </span>
  );
}

function Testimonials() {
  const [start, setStart] = useState(0);
  const total = TESTIMONIALS.length;
  const move = (step) => setStart((start + step + total) % total);
  const ordered = [...TESTIMONIALS.slice(start), ...TESTIMONIALS.slice(0, start)];

  return (
    <section className="pub-section pub-section--gray pub-center">
      <div className="pub-wrap">
        <h2>Testimonials</h2>
        <p>What parents, students and former students say.</p>
        <div className="pub-carousel">
          <button type="button" className="pub-nav pub-nav--prev" onClick={() => move(-1)} aria-label="Previous testimonial">
            <i className="bi bi-chevron-left" />
          </button>
          <div className="pub-cards">
            {ordered.slice(0, 3).map((t) => (
              <blockquote key={t.name} className="pub-card">
                <header className="pub-card__head">
                  <Avatar src={t.photo} name={t.name} />
                  <cite>
                    <strong>{t.name}</strong>
                    <span className="pub-card__role">
                      <i className={`bi ${ROLE_ICONS[t.role] || "bi-person-fill"}`} />
                      {t.role}
                    </span>
                    <span className="pub-card__stars" role="img" aria-label="5 out of 5 stars">
                      {[1, 2, 3, 4, 5].map((n) => <i key={n} className="bi bi-star-fill" />)}
                    </span>
                  </cite>
                </header>
                <i className="bi bi-quote pub-card__mark" />
                <p>{t.quote}</p>
              </blockquote>
            ))}
          </div>
          <button type="button" className="pub-nav pub-nav--next" onClick={() => move(1)} aria-label="Next testimonial">
            <i className="bi bi-chevron-right" />
          </button>
        </div>
      </div>
    </section>
  );
}

/* Link text for each home page row, in order */
const LINK_LABELS = ["Our offering", "Learn more"];

function Home({ page }) {
  const [intro, ...rows] = page.sections;
  return (
    <>
      <Slider />

      <section className="pub-section pub-intro">
        <div className="pub-wrap">
          <h2>{intro.heading}</h2>
          <p>{intro.text[0]}</p>
        </div>
      </section>

      <section className="pub-section pub-section--gray">
        <div className="pub-wrap">
          {rows.map((r, i) => (
            <article key={r.heading} className="pub-row">
              <img src={ROW_PHOTOS[i % ROW_PHOTOS.length]} alt={r.heading} loading="lazy" />
              <div>
                <h2>{r.heading}</h2>
                <p>{r.text[0]}</p>
                <Link to="/about" className="pub-link">{LINK_LABELS[i] || "Learn more"}</Link>
              </div>
            </article>
          ))}
        </div>
      </section>

      {PATHWAYS.length > 0 && (
        <section className="pub-section">
          <div className="pub-wrap pub-panel">
            <h3>Pathways and subjects</h3>
            {PATHWAYS.map((p) => <p key={p.name}><strong>{p.name}:</strong> {p.subjects}</p>)}
          </div>
        </section>
      )}

      {HISTORY.length > 0 && (
        <section className="pub-section pub-center">
          <div className="pub-wrap">
            <h2>Our history</h2>
            <div className="pub-timeline">
              {HISTORY.map((h) => <div key={h.year}><strong>{h.year}</strong><p>{h.text}</p></div>)}
            </div>
          </div>
        </section>
      )}

      {FACTS.length > 0 && (
        <div className="pub-wrap pub-facts">
          {FACTS.map((f) => <div key={f.label}><strong>{f.value}</strong><span>{f.label}</span></div>)}
        </div>
      )}

      {SHOW_TESTIMONIALS && <Testimonials />}
    </>
  );
}

/* ===== ABOUT PAGE: edit the words and photos here ===== */
/* DRAFT messages: get each leader's approval or use their own words.
   Add photos, e.g. "/photos/director.jpg". */
const LEADERS = [
  {
    role: "Director",
    name: "Sr. Patrick Nyabola",
    photo: "",
    message: "Our commitment is to give every learner a safe, caring school where talent and character can grow. We welcome families to walk this journey with us.",
  },
  {
    role: "Principal",
    name: "Mr. S. Lukas",
    photo: "",
    message: "At Junda High School, we believe in hard work, discipline and excellence. Together, let us build a brighter future for our learners.",
  },
];

/* Fades between the messages automatically or by tab. Pauses while the mouse is over it. */
function LeaderMessages() {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const t = setTimeout(() => setI((i + 1) % LEADERS.length), 7000);
    return () => clearTimeout(t);
  }, [i, paused]);

  return (
    <div className="pub-leaders" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <div className="pub-leaders__tabs">
        {LEADERS.map((l, n) => (
          <button key={l.role} type="button" className={n === i ? "is-on" : ""} aria-pressed={n === i} onClick={() => setI(n)}>{l.role}</button>
        ))}
      </div>
      {LEADERS.map((l, n) => (
        <figure key={l.role} className={`pub-head ${n === i ? "is-on" : ""}`}>
          {l.photo
            ? <img src={l.photo} alt={l.name || l.role} />
            : <span className="pub-head__empty"><i className="bi bi-person-fill" /></span>}
          <figcaption>
            <h3>{l.role}’s message</h3>
            <blockquote>“{l.message}”</blockquote>
            {l.name && <strong>{l.name}</strong>}
            <span>{l.role}</span>
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

const SCHOOL_LIFE = [
  ["1532094349884-543bc11b234d", "Science and laboratory work"],
  ["1461896836934-ffe607ba8211", "Sports"],
  ["1580582932707-520aed937b7b", "Classroom learning"],
  ["1521587760476-6c12a4b040da", "Library study"],
];

function About() {
  return (
    <div className="pub-wrap pub-about">
      <section className="pub-welcome">
        <div>
          <h2>Welcome to {SITE.name}</h2>
          <p>A mixed secondary school in {SITE.location}, committed to nurturing learners through quality education, discipline and personal development. We strive to provide an enabling environment where every student can achieve their full potential.</p>
          <a className="pub-pill" href="#school-life">Our school <i className="bi bi-arrow-right" /></a>
        </div>
        <LeaderMessages />
      </section>

      <section className="pub-who">
        <img src={img("1503676260728-1c00da094a0b")} alt="Students studying" />
        <div>
          <h2>Who we are</h2>
          <p>{SITE.name} is a mixed secondary school in {SITE.location}. We offer a balanced curriculum, dedicated teachers and a supportive learning environment that prepares students for higher education and lifelong success.</p>
        </div>
      </section>

      <section className="pub-motto">
        <div className="pub-motto__text">
          <h3>Our motto</h3>
          <strong>{SITE.motto}</strong>
          <p>Progress comes through effort, commitment, discipline and a willingness to learn.</p>
        </div>
        <div>
          <h3>Our values</h3>
          <div className="pub-values">
            {VALUES.map(([icon, label]) => (
              <div key={label}><i className={`bi ${icon}`} />{label}</div>
            ))}
          </div>
        </div>
      </section>

      <section className="pub-life pub-center" id="school-life">
        <h2>School life</h2>
        <p>A vibrant school community in academics, sports and co-curricular activities.</p>
        <div>
          {SCHOOL_LIFE.map(([id, label]) => <img key={id} src={img(id, 600)} alt={label} loading="lazy" />)}
        </div>
      </section>
    </div>
  );
}

/* No backend needed: the form opens the visitor's email app with the message ready. */
function ContactForm() {
  const [form, setForm] = useState({ name: "", phone: "", subject: "Admissions", message: "" });
  const change = (e) => setForm({ ...form, [e.target.name]: e.target.value });

  const submit = (e) => {
    e.preventDefault();
    const body = `${form.message}\n\nName: ${form.name}\nPhone: ${form.phone}`;
    window.location.href = `mailto:${SITE.email}?subject=${encodeURIComponent(form.subject)}&body=${encodeURIComponent(body)}`;
  };

  return (
    <form className="pub-form" onSubmit={submit}>
      <h2>Send us a message</h2>
      <label>Your name
        <input name="name" value={form.name} onChange={change} autoComplete="name" required />
      </label>
      <label>Phone number
        <input name="phone" type="tel" value={form.phone} onChange={change} autoComplete="tel" required />
      </label>
      <label>Subject
        <select name="subject" value={form.subject} onChange={change}>
          <option>Admissions</option>
          <option>School fees</option>
          <option>Portal help</option>
          <option>General enquiry</option>
        </select>
      </label>
      <label>Message
        <textarea name="message" rows="5" value={form.message} onChange={change} required />
      </label>
      <button type="submit">Open email to send</button>
      <small>This opens your email app. Press send there to deliver your message.</small>
    </form>
  );
}

function Contact() {
  const details = [
    ["bi-telephone", "Phone", SITE.phone, `tel:${SITE.phone.replace(/\s/g, "")}`],
    ["bi-envelope", "Email", SITE.email, `mailto:${SITE.email}`],
    ["bi-mailbox", "Postal address", SITE.postal],
    ["bi-geo-alt", "Town", `${SITE.location}, Kenya`],
    ["bi-facebook", "Facebook", "Junda High School", SITE.facebook],
  ].filter(([, , value]) => value);

  return (
    <section className="pub-section">
      <div className="pub-wrap pub-contact">
        <div>
          <h2>Reach us</h2>
          <p>Ask about admissions, fees, the student portal or anything else about the school.</p>
          <ul>
            {details.map(([icon, label, value, href]) => (
              <li key={label}>
                <i className={`bi ${icon}`} />
                <div>
                  <span>{label}</span>
                  {href ? <a href={href}>{value}</a> : <strong>{value}</strong>}
                </div>
              </li>
            ))}
          </ul>
        </div>
        <ContactForm />
      </div>
    </section>
  );
}

/* Home > Current page. The + opens links to the other pages. */
function Breadcrumb({ page }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [page.path]);

  return (
    <nav className="pub-crumb" aria-label="Breadcrumb">
      <div className="pub-wrap">
        <Link to="/">Home</Link>
        <i className="bi bi-chevron-right" aria-hidden="true" />
        <div className="pub-crumb__current">
          <h1>
            <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
              <span>{page.heading}</span>
              <i className={`bi ${open ? "bi-dash-lg" : "bi-plus-lg"}`} aria-hidden="true" />
            </button>
          </h1>
          {open && (
            <ul>
              {PAGES.filter((p) => p.path !== "/" && p.path !== page.path).map((p) => (
                <li key={p.path}><Link to={p.path}>{p.heading}</Link></li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </nav>
  );
}

function Inner({ page }) {
  return (
    <>
      <Breadcrumb page={page} />
      {page.path === "/about" && <About />}
      {page.path === "/contact" && <Contact />}
      {page.path !== "/about" && page.path !== "/contact" && (
        <section className="pub-section">
          <div className="pub-wrap pub-prose">
            {page.sections.map((s) => (
              <article key={s.heading}>
                <h2>{s.heading}</h2>
                {s.text.map((t) => <p key={t}>{t}</p>)}
              </article>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

/* Footer columns. "#" links do nothing yet: swap in a real route once the page exists. */
const FOOTER_LINKS = {
  "Quick links": [["Home", "/"], ["About us", "/about"], ["Contact us", "/contact"], ["News", "#"], ["Gallery", "#"]],
  "Admissions": [["How to apply", "#"], ["Fee structure", "#"], ["Downloads", "#"], ["Admission enquiry", "/contact"]],
  "Students and parents": [["Portal login", "/login"], ["Portal help", "/contact"], ["Term dates", "#"], ["School rules", "#"]],
};

function Footer() {
  return (
    <footer className="pub-footer">
      <div className="pub-wrap">
        <div>
          <h3>{SITE.name}</h3>
          <p>A mixed secondary school in {SITE.location}.</p>
          <p>Motto: {SITE.motto}</p>
          <div className="pub-social">
            {SITE.facebook && <a href={SITE.facebook} aria-label="Facebook"><i className="bi bi-facebook" /></a>}
            <A to="#" aria-label="X"><i className="bi bi-twitter-x" /></A>
          </div>
        </div>
        {Object.entries(FOOTER_LINKS).map(([title, links]) => (
          <nav key={title} className="pub-footer__links" aria-label={title}>
            <h3>{title}</h3>
            {links.map(([label, to]) => <A key={label} to={to}>{label}</A>)}
          </nav>
        ))}
        <div className="pub-footer__contact">
          <h3>Contact details</h3>
          <p><i className="bi bi-geo-alt" />{SITE.location}, Kenya</p>
          {SITE.postal && <p><i className="bi bi-mailbox" />{SITE.postal}</p>}
          {SITE.phone && <p><i className="bi bi-telephone" /><a href={`tel:${SITE.phone.replace(/\s/g, "")}`}>{SITE.phone}</a></p>}
          {SITE.email && <p><i className="bi bi-envelope" /><a href={`mailto:${SITE.email}`}>{SITE.email}</a></p>}
        </div>
      </div>
      <p className="pub-copy">© {new Date().getFullYear()} {SITE.name}. All rights reserved.</p>
    </footer>
  );
}

export default function PublicPage({ page }) {
  useEffect(() => {
    document.title = page.title;
    document.querySelector('meta[name="description"]')?.setAttribute("content", page.description);
    document.querySelector('link[rel="canonical"]')?.setAttribute("href", SITE.url + page.path);
    window.scrollTo(0, 0);
  }, [page]);

  return (
    <div className="pub">
      <Header path={page.path} />
      <main>{page.path === "/" ? <Home page={page} /> : <Inner page={page} />}</main>
      <Footer />
    </div>
  );
}
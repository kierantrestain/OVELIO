// OVELIO 3.0 landing-page catalogue (workstream E): pages composed from the reusable sections (./sections) for ten
// industries and eleven use cases. Every page has exactly one hero (one h1), at most one form block with a form
// definition that has an email field and a consent statement, and a section sequence at least two sections away from
// every other catalogue page. Claims render as required placeholders, so the publish check refuses them until edited.
import type { FormField, FormTemplate, PageTemplate, PageTemplateCategory } from '@/contracts/sites';
import type { IndustryPack } from '../industries';
import { industryPacks, pickCombination, signatureDistance } from '../industries';
import type { Theme } from './kit';
import { fonts, kitCss, theme } from './kit';
import type { PageCopy, SectionCtx } from './sections';
import { sectionDefs } from './sections';

const byId = new Map(sectionDefs.map(def => [def.id, def]));
const formSections = new Set(sectionDefs.filter(def => def.form).map(def => def.id));

const field = {
  email: (label = 'Email address'): FormField => ({ key: 'email', label, type: 'email', required: true, placeholder: 'you@example.com', mapsTo: 'email' }),
  first: (half = true): FormField => ({ key: 'first_name', label: 'First name', type: 'text', required: true, mapsTo: 'firstName', ...(half ? { width: 'half' as const } : {}) }),
  last: (): FormField => ({ key: 'last_name', label: 'Last name', type: 'text', required: false, mapsTo: 'lastName', width: 'half' }),
  company: (): FormField => ({ key: 'company', label: 'Company', type: 'text', required: false, mapsTo: 'company' }),
  phone: (): FormField => ({ key: 'phone', label: 'Phone', type: 'phone', required: false, mapsTo: 'phone' }),
  select: (key: string, label: string, options: string[], required = false): FormField => ({ key, label, type: 'select', required, options, mapsTo: 'none' }),
  message: (label: string): FormField => ({ key: 'message', label, type: 'textarea', required: false, mapsTo: 'none' }),
};

const optIn = (text = 'Yes, send me occasional updates by email. I can unsubscribe at any time.', required = false) => ({ enabled: true, text, required });

type UseCase = {
  key: string;
  label: string;
  category: PageTemplateCategory;
  perIndustry: number;
  /** 'one' needs exactly one form block, 'none' allows none, 'optional' allows at most one. */
  forms: 'one' | 'none' | 'optional';
  booking?: boolean;
  copy: (pack: IndustryPack, variant: number) => PageCopy;
  form: (pack: IndustryPack) => FormTemplate;
  recipes: string[][][];
};

const lower = (value: string) => value.charAt(0).toLowerCase() + value.slice(1);
const article = (word: string) => (/^[aeiou]/i.test(word) ? 'an ' : 'a ') + word;
const upper = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const O = (ids: string[]) => ['', ...ids];

const HERO = ['hero-split-art', 'hero-split-photo-left', 'hero-centered', 'hero-centered-media', 'hero-overlay', 'hero-cards', 'hero-minimal', 'hero-video'];
const FOOT = ['footer-simple', 'footer-columns', 'footer-centered', 'footer-contact'];
const FAQ = ['faq-accordion', 'faq-columns', 'faq-sidehead', 'faq-cards', 'faq-grouped'];
const QUOTES = ['testimonials-grid', 'testimonials-single', 'testimonials-photo', 'testimonials-row', 'testimonials-band', 'testimonials-masonry', 'testimonials-video'];
const PROCESS = ['process-row', 'process-vertical', 'process-cards', 'process-line', 'process-split'];
const FORM = ['form-centered', 'form-benefits', 'form-image', 'form-contact-details', 'form-compact', 'cta-form'];

const enquiryForm = (pack: IndustryPack, name: string, message: string, submit: string, tags: string[]): FormTemplate => ({
  name,
  fields: [field.first(), field.last(), field.email(), field.phone(), field.select('service', 'What do you need?', [...pack.services.map(item => item.title), 'Something else'], true), field.message(message)],
  settings: { submitLabel: submit, successMessage: 'Thank you. We have your details and will reply by email.', tags, consent: optIn() },
});

export const pageUseCases: UseCase[] = [
  {
    key: 'service-enquiry', label: 'Service enquiry', category: 'Services', perIndustry: 3, forms: 'one',
    copy: (pack, v) => {
      const service = pack.services[v % pack.services.length];
      return { eyebrow: pack.label, headline: `${service.title} from ${article(pack.offering)} that keeps you informed`, lead: `${service.body} Tell us what you need and we will reply with next steps.`, cta: 'Send an enquiry', formTitle: 'Tell us what you need', bullets: pack.steps.map(step => step.title) };
    },
    form: pack => enquiryForm(pack, 'Enquiry', 'How can we help?', 'Send enquiry', ['enquiry']),
    recipes: [
      [[...HERO, 'hero-form'], ['features-grid-3', 'features-icons-4', 'features-zigzag', 'features-bento', 'services-cards', 'services-columns', 'services-accordion', 'services-image-list', 'features-details'], O(['testimonials-grid', 'testimonials-single', 'testimonials-masonry', 'logos-row']), PROCESS, O(FAQ), [...FORM, 'cta-band', 'cta-split', 'cta-two-cards'], FOOT],
      [['hero-split-art', 'hero-centered', 'hero-minimal', 'hero-overlay', 'hero-form'], ['services-packages', 'services-strip', 'features-checklist', 'compare-with-without'], ['story-split', 'story-values', 'team-grid', 'team-founder', 'story-timeline'], QUOTES, [...FORM, 'cta-checklist'], FOOT],
    ],
  },
  {
    key: 'quote-request', label: 'Quote request', category: 'Lead generation', perIndustry: 2, forms: 'one',
    copy: (pack, v) => {
      const service = pack.services[(v + 1) % pack.services.length];
      return { eyebrow: 'Free, no-obligation quote', headline: `Get a clear quote for ${lower(service.title)}`, lead: `${service.body} Itemised, in writing, before anything is agreed.`, cta: 'Request a quote', formTitle: 'Request your quote', bullets: ['Itemised in writing', 'No obligation', 'A reply from a person'] };
    },
    form: pack => enquiryForm(pack, 'Quote request', 'Describe the job', 'Request my quote', ['quote-request']),
    recipes: [
      [['hero-form', 'hero-split-photo-left', 'hero-overlay', 'hero-centered'], ['services-cards', 'services-image-list', 'areas-list', 'services-strip'], ['trust-guarantee', 'trust-policies', 'logos-accreditations'], PROCESS, O(['media-gallery', 'gallery-mosaic', 'compare-before-after']), FORM, FOOT],
      [['hero-cards', 'hero-minimal', 'hero-split-art', 'hero-form'], ['pricing-from', 'pricing-list', 'pricing-table'], O(QUOTES), FAQ, FORM, FOOT],
    ],
  },
  {
    key: 'lead-magnet', label: 'Lead magnet', category: 'Lead magnets', perIndustry: 2, forms: 'one',
    copy: pack => ({ eyebrow: 'Free guide', headline: `Free: ${lower(pack.magnet.name)}`, lead: `${pack.magnet.promise} Enter your email and we will send it straight away.`, cta: 'Get the guide', formTitle: 'Where should we send it?', bullets: pack.tips }),
    form: () => ({ name: 'Guide download', fields: [field.first(false), field.email()], settings: { submitLabel: 'Send me the guide', successMessage: 'Thank you. Check your inbox for the download link.', tags: ['lead-magnet'], consent: optIn() } }),
    recipes: [
      [['hero-split-art', 'hero-centered', 'hero-minimal', 'hero-overlay'], ['magnet-split'], ['magnet-inside', 'features-list', 'features-numbered', 'features-checklist'], O(['testimonials-single', 'testimonials-band', 'story-mission']), O(['faq-accordion', 'faq-cards']), ['footer-simple', 'footer-centered']],
      [['hero-form'], ['magnet-inside', 'features-numbered', 'features-list', 'features-details'], O(['magnet-banner', 'magnet-centered', 'resources-list']), O(['testimonials-single', 'testimonials-row', 'stats-single']), O(FAQ), ['footer-simple', 'footer-centered', 'footer-columns']],
    ],
  },
  {
    key: 'event', label: 'Event registration', category: 'Events', perIndustry: 2, forms: 'one',
    copy: pack => ({ eyebrow: pack.event.format, headline: `${pack.event.name}: ${pack.event.topic}`, lead: `${upper(article(lower(pack.event.format)))} for ${pack.audience} on ${pack.event.topic}. Places are limited, so reserve yours now.`, cta: 'Reserve a place', formTitle: 'Reserve your place', bullets: ['Practical, not a sales pitch', 'Time for your questions', 'Free to attend'] }),
    form: () => ({ name: 'Event registration', fields: [field.first(), field.last(), field.email(), field.company()], settings: { submitLabel: 'Reserve my place', successMessage: 'You are booked in. We will email the details and a calendar invitation.', tags: ['event-registration'], consent: optIn('Yes, tell me about future events by email. I can unsubscribe at any time.') } }),
    recipes: [
      [['hero-countdown', 'hero-centered-media', 'hero-overlay', 'hero-split-art'], ['agenda-rows', 'agenda-timeline', 'agenda-days'], ['agenda-speakers', 'team-compact'], O(['event-venue']), O(['countdown-band', 'countdown-split']), ['form-centered', 'form-benefits', 'cta-form', 'form-compact'], O(FAQ), FOOT],
      [['hero-form'], ['countdown-card', 'countdown-band'], ['agenda-rows', 'agenda-timeline', 'agenda-days'], ['event-venue', 'media-gallery', 'gallery-mosaic'], O(FAQ), FOOT],
    ],
  },
  {
    key: 'webinar', label: 'Webinar sign-up', category: 'Webinars', perIndustry: 2, forms: 'one',
    copy: pack => ({ eyebrow: 'Free webinar', headline: `Webinar: ${pack.event.topic}`, lead: 'Live online, with time for questions. Everyone who registers gets the recording.', cta: 'Register free', formTitle: 'Save your seat', bullets: pack.tips }),
    form: () => ({ name: 'Webinar registration', fields: [field.first(false), field.email(), field.company()], settings: { submitLabel: 'Register', successMessage: 'You are registered. The joining link is on its way by email.', tags: ['webinar'], consent: optIn() } }),
    recipes: [
      [['hero-form', 'hero-video'], ['features-numbered', 'features-list', 'magnet-inside', 'features-grid-2'], ['agenda-speakers', 'team-compact', 'team-founder'], O(['countdown-card', 'countdown-split']), O(['form-centered', 'form-compact', 'cta-form']), O(FAQ), FOOT],
      [['hero-countdown', 'hero-minimal', 'hero-centered'], ['video-center', 'video-split'], ['features-checklist', 'features-grid-2', 'agenda-rows'], ['form-centered', 'form-compact', 'cta-form', 'form-benefits'], FOOT],
    ],
  },
  {
    key: 'booking', label: 'Booking', category: 'Bookings', perIndustry: 2, forms: 'none', booking: true,
    copy: pack => ({ eyebrow: pack.label, headline: `${pack.booking} online`, lead: `Choose a time that suits you. You will get a confirmation by email, and you can change it later.`, cta: pack.booking, formTitle: 'Ask a question', bullets: pack.steps.map(step => step.title) }),
    form: pack => enquiryForm(pack, 'Booking question', 'Your question', 'Send', ['booking-question']),
    recipes: [
      [['hero-booking', 'hero-split-photo-left', 'hero-overlay', 'hero-centered'], ['services-packages', 'pricing-from', 'pricing-list', 'menu-columns', 'menu-cards'], ['booking-steps', 'booking-hours', 'booking-card'], O(QUOTES), ['cta-booking', 'contact-hours', 'contact-map', 'contact-cards'], FOOT],
      [['hero-booking', 'hero-cards', 'hero-minimal'], ['booking-steps', 'process-row', 'process-line'], ['team-grid', 'team-rows', 'team-compact'], O(FAQ), ['cta-booking', 'booking-card'], FOOT],
    ],
  },
  {
    key: 'product-launch', label: 'Product launch', category: 'Products', perIndustry: 2, forms: 'optional',
    copy: pack => ({ eyebrow: 'New', headline: pack.launch.name, lead: pack.launch.promise, cta: 'Find out more', formTitle: 'Keep me posted', bullets: pack.products.slice(0, 3).map(item => item.title) }),
    form: () => ({ name: 'Launch interest', fields: [field.first(false), field.email()], settings: { submitLabel: 'Keep me posted', successMessage: 'Thank you. We will email you with launch details.', tags: ['launch-interest'], consent: optIn('Yes, email me about this launch and related news. I can unsubscribe at any time.', true) } }),
    recipes: [
      [['hero-centered-media', 'hero-split-art', 'hero-video', 'hero-overlay'], ['products-spotlight', 'products-features', 'products-grid'], ['features-bento', 'features-zigzag', 'features-image-cards'], O(['compare-table', 'compare-with-without']), ['pricing-three', 'pricing-two', 'pricing-single'], O(FAQ), ['cta-band', 'cta-dark', 'cta-image', 'form-compact'], FOOT],
      [['hero-minimal', 'hero-cards'], ['video-center', 'video-split'], ['products-spotlight', 'products-features', 'products-grid'], O(QUOTES), ['newsletter-band', 'cta-dark', 'cta-image'], FOOT],
    ],
  },
  {
    key: 'waitlist', label: 'Waitlist', category: 'Waitlists', perIndustry: 1, forms: 'one',
    copy: pack => ({ eyebrow: 'Coming soon', headline: `Be first to try ${lower(pack.launch.name)}`, lead: `${pack.launch.promise} Join the list and we will email you when it opens.`, cta: 'Join the waitlist', formTitle: 'Join the waitlist', bullets: ['Early access', 'One email when it opens', 'Unsubscribe at any time'] }),
    form: () => ({ name: 'Waitlist', fields: [field.email()], settings: { submitLabel: 'Join the waitlist', successMessage: 'You are on the list. We will email you when it opens.', tags: ['waitlist'], consent: optIn('Yes, email me when it opens and with related news. I can unsubscribe at any time.', true) } }),
    recipes: [
      [['hero-form', 'hero-minimal', 'hero-centered', 'hero-countdown'], ['features-grid-2', 'features-icons-4', 'features-checklist', 'products-spotlight'], O(['countdown-band', 'process-line', 'story-mission']), ['form-centered', 'form-compact', 'newsletter-card', 'cta-form'], O(FAQ), ['footer-simple', 'footer-centered']],
    ],
  },
  {
    key: 'recruitment', label: 'Recruitment', category: 'Lead generation', perIndustry: 2, forms: 'one',
    copy: pack => ({ eyebrow: 'We are hiring', headline: `Join our ${pack.offering} as ${article(lower(pack.role.title))}`, lead: `${pack.role.body} Apply in a few minutes; we reply to every application.`, cta: 'See open roles', formTitle: 'Apply now', bullets: ['A reply to every application', 'A clear interview process', 'Questions welcome'] }),
    form: pack => ({
      name: 'Job application',
      fields: [field.first(), field.last(), field.email(), field.phone(), field.select('role', 'Which role?', [pack.role.title, 'Other / general application'], true), field.message('Tell us about yourself')],
      settings: { submitLabel: 'Send application', successMessage: 'Thank you for applying. We will reply by email.', tags: ['job-application'], consent: optIn('Yes, keep me informed about future roles by email. I can unsubscribe at any time.') },
    }),
    recipes: [
      [['hero-split-photo-left', 'hero-centered', 'hero-overlay', 'hero-cards'], ['jobs-list', 'jobs-cards'], ['jobs-benefits', 'story-values', 'team-grid'], O(['testimonials-single', 'testimonials-video']), ['jobs-apply'], O(FAQ), FOOT],
      [['hero-form', 'hero-minimal'], ['story-mission', 'story-split'], ['jobs-list', 'jobs-cards'], ['jobs-benefits', 'process-row'], O(['form-benefits', 'form-centered']), FOOT],
    ],
  },
  {
    key: 'thank-you', label: 'Thank-you page', category: 'Lead generation', perIndustry: 1, forms: 'none',
    copy: pack => ({ eyebrow: 'Thank you', headline: 'Thank you', lead: `We have your details. Here is what happens next with our ${pack.offering}.`, cta: 'Back to the home page', formTitle: '', bullets: [] }),
    form: () => ({ name: 'Unused', fields: [], settings: {} }),
    recipes: [
      [['thanks-centered'], ['thanks-next', 'thanks-download', 'process-line', 'process-row'], O(['resources-list', 'resources-featured', 'social-follow', 'story-mission']), O(['cta-inline', 'cta-booking', 'contact-cards']), ['footer-simple', 'footer-centered', 'footer-columns']],
    ],
  },
  {
    key: 'newsletter-signup', label: 'Newsletter sign-up', category: 'Lead magnets', perIndustry: 1, forms: 'one',
    copy: pack => ({ eyebrow: 'Newsletter', headline: `Useful notes for ${pack.audience} from our ${pack.offering}`, lead: `${upper(pack.articles[0].title)}, ${lower(pack.articles[1].title)} and more. Unsubscribe at any time.`, cta: 'Subscribe', formTitle: 'Subscribe', bullets: pack.articles.slice(0, 3).map(item => item.title) }),
    form: () => ({ name: 'Newsletter sign-up', fields: [field.first(false), field.email()], settings: { submitLabel: 'Subscribe', successMessage: 'Thank you. Please check your inbox to confirm your subscription.', tags: ['newsletter'], consent: optIn('Yes, send me the newsletter by email. I can unsubscribe at any time.', true) } }),
    recipes: [
      [['hero-minimal', 'hero-centered', 'hero-split-art', 'hero-form'], ['newsletter-topics', 'newsletter-archive', 'features-list', 'resources-list'], O(['testimonials-single', 'story-mission']), O(['newsletter-band', 'newsletter-card', 'form-compact']), ['footer-simple', 'footer-centered', 'footer-newsletter']],
    ],
  },
];

export function packTheme(pack: IndustryPack): Theme {
  const p = pack.palette;
  return theme({
    accent: p.accent, accentSoft: p.soft, ink: p.ink, alt: p.alt, heroBg: p.heroBg, heroInk: p.heroInk, heroMuted: p.heroMuted, radius: p.radius,
    ...(p.serif ? { headingFont: fonts.serif, headingWeight: 600, headingSpacing: '-0.01em' } : {}),
  });
}

/** Repeated id attributes get a numeric suffix so each page keeps unique anchors (links still reach the first). */
function uniqueIds(html: string): string {
  const seen = new Map<string, number>();
  return html.replace(/\sid="([^"]+)"/g, (_, id: string) => {
    const count = (seen.get(id) ?? 0) + 1;
    seen.set(id, count);
    return count === 1 ? ` id="${id}"` : ` id="${id}-${count}"`;
  });
}

const bookingSections = new Set(sectionDefs.filter(def => def.render({
  pack: industryPacks[0], t: theme({}), n: 0,
  copy: { eyebrow: 'x', headline: 'x', lead: 'x', cta: 'x', formTitle: 'x', bullets: ['x'] },
}).includes('data-ovelio-booking')).map(def => def.id));

export type CataloguePage = PageTemplate & { signature: string[] };

const MIN_DISTANCE = 2;

function build(): CataloguePage[] {
  const pages: CataloguePage[] = [];
  const bodies: string[][] = [];
  industryPacks.forEach((pack, industryIndex) => {
    const t = packTheme(pack);
    const css = kitCss(t);
    for (const useCase of pageUseCases) {
      for (let variant = 0; variant < useCase.perIndustry; variant++) {
        const seed = industryIndex * 97 + variant * 13 + useCase.key.length * 5;
        let choice: string[] | null = null;
        for (let offset = 0; offset < useCase.recipes.length && !choice; offset++) {
          const slots = useCase.recipes[(variant + industryIndex + offset) % useCase.recipes.length];
          choice = pickCombination(slots, seed, candidate => {
            const ids = candidate.filter(Boolean);
            const forms = ids.filter(id => formSections.has(id)).length;
            if (useCase.forms === 'one' ? forms !== 1 : useCase.forms === 'none' ? forms !== 0 : forms > 1) return false;
            if (useCase.booking && !ids.some(id => bookingSections.has(id))) return false;
            const body = ids.slice(0, -1);
            return bodies.every(other => signatureDistance(body, other) >= MIN_DISTANCE);
          });
        }
        if (!choice) continue; // honest shortfall: no structurally distinct layout left for this slot
        const signature = choice.filter(Boolean);
        const copy = useCase.copy(pack, variant);
        const ctx: SectionCtx = { pack, t, copy, n: industryIndex + variant };
        const html = uniqueIds(signature.map(id => byId.get(id)!.render(ctx)).join('\n'));
        const hasForm = signature.some(id => formSections.has(id));
        bodies.push(signature.slice(0, -1));
        const hero = signature[0].replace(/^(hero|thanks)-/, '');
        pages.push({
          key: `p-${pack.key}-${useCase.key}-${variant + 1}`,
          name: `${useCase.label} · ${pack.label}${useCase.perIndustry > 1 ? ` ${variant + 1}` : ''}`,
          category: useCase.category,
          description: `${useCase.label} page for ${pack.label.toLowerCase()}: ${signature.slice(1, -1).map(id => byId.get(id)!.name.split(':')[0].toLowerCase()).filter((part, index, list) => list.indexOf(part) === index).join(', ')}.`,
          palette: [t.accent, t.alt, t.bg],
          hasForm, form: hasForm ? useCase.form(pack) : undefined,
          industry: pack.key, source: 'factory', useCase: useCase.key, layout: hero,
          tags: [useCase.label.toLowerCase(), pack.label.toLowerCase(), ...signature.map(id => byId.get(id)!.category.toLowerCase()).filter((part, index, list) => list.indexOf(part) === index)],
          seo: { title: copy.headline, description: copy.lead.slice(0, 155) },
          html, css, signature,
        });
      }
    }
  });
  return pages;
}

/** The composed catalogue: 20 pages per industry across eleven use cases. */
export const cataloguePages: CataloguePage[] = build();
export const pageIndustries = industryPacks.map(pack => ({ key: pack.key, label: pack.label }));

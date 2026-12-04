// OVELIO 3.0 starter campaign kits (workstream E). A kit is a plan, not content: it names catalogue templates (pages
// and emails) and the workflow that connects them. Applying a kit (src/server/templates/kits.ts) creates every piece
// as an unpublished draft, so nothing reaches a contact until someone reviews, fills the placeholders and publishes.
import { industryPacks } from './industries';

export const kitTypes = [
  { key: 'lead-generation', label: 'Lead generation', objective: 'Capture enquiries and follow them up', channels: ['Landing pages', 'Email'] },
  { key: 'bookings', label: 'Bookings', objective: 'Fill the diary and follow up after each appointment', channels: ['Landing pages', 'Email'] },
  { key: 'product-launch', label: 'Product launch', objective: 'Build a waitlist and announce the launch', channels: ['Landing pages', 'Email'] },
  { key: 'event', label: 'Event', objective: 'Register attendees and remind them before the day', channels: ['Landing pages', 'Email'] },
  { key: 'newsletter-growth', label: 'Newsletter growth', objective: 'Grow a consented newsletter audience and welcome new readers', channels: ['Landing pages', 'Email'] },
  { key: 'retention', label: 'Retention', objective: 'Keep existing customers coming back', channels: ['Email'] },
  { key: 'service-promotion', label: 'Service promotion', objective: 'Promote one service and route interest to the team', channels: ['Landing pages', 'Email'] },
  { key: 'reactivation', label: 'Reactivation', objective: 'Win back customers who have gone quiet', channels: ['Email'] },
] as const;
export type KitTypeKey = (typeof kitTypes)[number]['key'];

/** One email the kit's workflow sends, after `delayDays` from the previous step. */
export type KitEmail = { templateKey: string; delayDays: number; purpose: string };

export type StarterKit = {
  key: string;
  name: string;
  type: KitTypeKey;
  industry: string;
  description: string;
  objective: string;
  channels: string[];
  /** Tag added to everyone the kit's workflow enrols: the kit's audience. */
  tag: string;
  /** Landing page template (catalogue key) with the form that starts the workflow. */
  page?: string;
  /** Thank-you page template shown after the form is submitted. */
  thankYou?: string;
  /** What starts the workflow when the kit has no form. */
  trigger: { type: 'form.submitted' } | { type: 'appointment.booked' } | { type: 'contact.tagged'; tag: string };
  emails: KitEmail[];
  /** Add a CRM follow-up task for the record owner at the end of the workflow. */
  followUpTask: boolean;
};

const types = new Map(kitTypes.map(item => [item.key, item]));

/** Which kit types each industry gets: five per industry, 50 in all. */
const plan: Record<string, KitTypeKey[]> = {
  'professional-services': ['lead-generation', 'bookings', 'event', 'newsletter-growth', 'service-promotion'],
  construction: ['lead-generation', 'service-promotion', 'retention', 'reactivation', 'newsletter-growth'],
  property: ['lead-generation', 'bookings', 'event', 'newsletter-growth', 'retention'],
  retail: ['lead-generation', 'product-launch', 'event', 'retention', 'reactivation'],
  hospitality: ['lead-generation', 'bookings', 'event', 'product-launch', 'reactivation'],
  'beauty-fitness': ['lead-generation', 'bookings', 'product-launch', 'retention', 'reactivation'],
  education: ['lead-generation', 'bookings', 'event', 'newsletter-growth', 'product-launch'],
  recruitment: ['lead-generation', 'event', 'newsletter-growth', 'service-promotion', 'retention'],
  'media-creative': ['lead-generation', 'product-launch', 'newsletter-growth', 'service-promotion', 'reactivation'],
  manufacturing: ['lead-generation', 'event', 'service-promotion', 'retention', 'product-launch'],
};

const quoteLed = new Set(['construction', 'manufacturing']);

function build(): StarterKit[] {
  const kits: StarterKit[] = [];
  for (const pack of industryPacks) {
    const e = (useCase: string, n = 1) => `c-${pack.key}-${useCase}-${n}`;
    const p = (useCase: string, n = 1) => `p-${pack.key}-${useCase}-${n}`;
    for (const type of plan[pack.key]) {
      const meta = types.get(type)!;
      const base = { key: `${pack.key}-${type}`, type, industry: pack.key, objective: meta.objective, channels: [...meta.channels], tag: `kit-${type}` };
      const thankYou = p('thank-you');
      switch (type) {
        case 'lead-generation': {
          const page = quoteLed.has(pack.key) ? p('quote-request') : p('service-enquiry');
          kits.push({ ...base, name: `${pack.label}: ${quoteLed.has(pack.key) ? 'quote requests' : 'enquiries'}`, page, thankYou, trigger: { type: 'form.submitted' }, followUpTask: true,
            description: `A ${quoteLed.has(pack.key) ? 'quote request' : 'service enquiry'} page with its form, a thank-you page, two follow-up emails and a follow-up task for the owner.`,
            emails: [{ templateKey: e('lead-nurture', 1), delayDays: 0, purpose: 'Thank them and set expectations' }, { templateKey: e('lead-nurture', 2), delayDays: 3, purpose: 'Share something useful while they decide' }] });
          break;
        }
        case 'bookings':
          kits.push({ ...base, name: `${pack.label}: online bookings`, page: p('booking'), trigger: { type: 'appointment.booked' }, followUpTask: false,
            description: 'A booking page, a promotion email to send to your list, and a follow-up email after each booking.',
            emails: [{ templateKey: e('announcement', 1), delayDays: 0, purpose: 'Announce online booking (send to your list)' }, { templateKey: e('retention', 1), delayDays: 2, purpose: 'Follow up after the booking' }] });
          break;
        case 'product-launch':
          kits.push({ ...base, name: `${pack.label}: ${pack.launch.name.toLowerCase()} launch`, page: p('waitlist'), thankYou, trigger: { type: 'form.submitted' }, followUpTask: false,
            description: `A waitlist page for ${pack.launch.name.toLowerCase()}, a thank-you page, a welcome email for the list and the launch announcement.`,
            emails: [{ templateKey: e('onboarding', 1), delayDays: 0, purpose: 'Confirm their place on the list' }, { templateKey: e('launch', 1), delayDays: 14, purpose: 'Announce the launch' }] });
          break;
        case 'event':
          kits.push({ ...base, name: `${pack.label}: ${pack.event.name.toLowerCase()}`, page: p('event'), thankYou, trigger: { type: 'form.submitted' }, followUpTask: false,
            description: `A registration page for ${pack.event.name.toLowerCase()}, a thank-you page, an invitation email, a reminder and a follow-up.`,
            emails: [{ templateKey: e('event', 1), delayDays: 0, purpose: 'Confirm the registration' }, { templateKey: e('event', 2), delayDays: 5, purpose: 'Remind them before the day' }, { templateKey: e('event', 3), delayDays: 3, purpose: 'Follow up afterwards' }] });
          break;
        case 'newsletter-growth':
          kits.push({ ...base, name: `${pack.label}: newsletter sign-ups`, page: p('newsletter-signup'), thankYou, trigger: { type: 'form.submitted' }, followUpTask: false,
            description: 'A newsletter sign-up page with explicit consent, a thank-you page, a welcome email and a first issue.',
            emails: [{ templateKey: e('onboarding', 2), delayDays: 0, purpose: 'Welcome new subscribers' }, { templateKey: e('editorial-newsletter', 1), delayDays: 7, purpose: 'Their first issue' }] });
          break;
        case 'retention':
          kits.push({ ...base, name: `${pack.label}: customer retention`, trigger: { type: 'contact.tagged', tag: 'customer' }, followUpTask: false,
            description: 'A workflow for contacts tagged "customer": a check-in, a useful update and an offer, spaced over two months.',
            emails: [{ templateKey: e('retention', 1), delayDays: 14, purpose: 'Check in after the first purchase' }, { templateKey: e('company-update', 1), delayDays: 21, purpose: 'Share what is new' }, { templateKey: e('offer', 1), delayDays: 21, purpose: 'A thank-you offer' }] });
          break;
        case 'service-promotion':
          kits.push({ ...base, name: `${pack.label}: promote ${pack.services[0].title.toLowerCase()}`, page: p('service-enquiry', 2), thankYou, trigger: { type: 'form.submitted' }, followUpTask: true,
            description: `A page promoting ${pack.services[0].title.toLowerCase()}, a thank-you page, an announcement to send to your list and a follow-up task for the owner.`,
            emails: [{ templateKey: e('announcement', 2), delayDays: 0, purpose: 'Reply to the enquiry with next steps' }, { templateKey: e('offer', 2), delayDays: 4, purpose: 'A reminder with your offer' }] });
          break;
        case 'reactivation':
          kits.push({ ...base, name: `${pack.label}: win back quiet customers`, trigger: { type: 'contact.tagged', tag: 'lapsed' }, followUpTask: true,
            description: 'A workflow for contacts tagged "lapsed": a we-miss-you email, an offer a week later and a task for the owner.',
            emails: [{ templateKey: e('retention', 2), delayDays: 0, purpose: 'We miss you' }, { templateKey: e('offer', 3), delayDays: 7, purpose: 'An offer to come back' }] });
          break;
      }
    }
  }
  return kits;
}

export const starterKits: StarterKit[] = build();

export function findStarterKit(key: string): StarterKit | undefined {
  return starterKits.find(kit => kit.key === key);
}

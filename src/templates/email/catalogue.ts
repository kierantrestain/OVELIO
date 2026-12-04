// OVELIO 3.0 email catalogue (workstream E). Templates are composed from block archetypes, each with structurally
// different variants (different column layouts, media and reading order, not colour swaps), filled from an industry
// content pack. Every template records its ordered block signature; generation rejects a template whose body
// (header and footer excluded) is within one block of any template already accepted, so no two templates differ by a
// single swapped block. Claims (prices, figures, quotes, dates, venues) are required placeholders.
import type { TemplateCategory } from '@/contracts/studio';
import type { IndustryPack, Item } from '../industries';
import { industryPacks, pickCombination, signatureDistance } from '../industries';
import { placeholder } from '../placeholders';
import type { EmailTemplate } from './shared';
import { badge, button, column, divider, email, footer, heading, heroArt, image, rows, section, spacer, text, thumb } from './shared';

const e = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ph = (value: string, hint: string) => placeholder(e(value), hint);
const muted = '[[brand.muted]]';

export type EmailUseCase =
  | 'editorial-newsletter' | 'company-update' | 'announcement' | 'offer' | 'launch' | 'event' | 'onboarding' | 'retention'
  | 'lead-nurture' | 'sales-follow-up' | 'transactional';

export const emailUseCases: { key: EmailUseCase; label: string; category: TemplateCategory; perIndustry: number; marketing: boolean }[] = [
  { key: 'editorial-newsletter', label: 'Editorial newsletter', category: 'Newsletter', perIndustry: 3, marketing: true },
  { key: 'company-update', label: 'Company update', category: 'Announcement', perIndustry: 2, marketing: true },
  { key: 'announcement', label: 'Announcement', category: 'Announcement', perIndustry: 2, marketing: true },
  { key: 'offer', label: 'Offer', category: 'Promotion', perIndustry: 3, marketing: true },
  { key: 'launch', label: 'Launch', category: 'Product launch', perIndustry: 2, marketing: true },
  { key: 'event', label: 'Event', category: 'Event', perIndustry: 3, marketing: true },
  { key: 'onboarding', label: 'Onboarding', category: 'Welcome series', perIndustry: 2, marketing: true },
  { key: 'retention', label: 'Retention', category: 'Customer retention', perIndustry: 2, marketing: true },
  { key: 'lead-nurture', label: 'Lead nurture', category: 'B2B marketing', perIndustry: 2, marketing: true },
  { key: 'sales-follow-up', label: 'Sales follow-up', category: 'Sales', perIndustry: 2, marketing: true },
  { key: 'transactional', label: 'Transactional', category: 'Transactional', perIndustry: 2, marketing: false },
];

/** The words a use case puts in the hero and the call to action. */
type Copy = { kicker: string; headline: string; intro: string; cta: string; subject: string; preheader: string; items: Item[] };

function copyFor(useCase: EmailUseCase, pack: IndustryPack, variant: number): Copy {
  const greet = 'Hi {{contact.first_name | there}},';
  switch (useCase) {
    case 'editorial-newsletter': return [
      { kicker: 'Monthly notes', headline: `This month at [[brand.name]]`, intro: `${greet} here is what is new, useful and worth your time this month.`, cta: 'Read on our website', subject: 'This month at [[brand.name]]', preheader: `Stories and ideas for our ${pack.audience}.`, items: pack.articles },
      { kicker: 'The edit', headline: 'Ideas worth a few minutes', intro: `${greet} a short selection of reading we think you will find useful.`, cta: 'See all articles', subject: 'Ideas worth a few minutes', preheader: 'A short selection of reading for this week.', items: pack.articles.slice(1) },
      { kicker: 'Field notes', headline: `Notes from our ${pack.offering}`, intro: `${greet} a look behind the scenes and a few practical tips.`, cta: 'Read the full issue', subject: `Notes from our ${pack.offering}`, preheader: 'Behind the scenes and practical tips.', items: [...pack.articles].reverse() },
    ][variant % 3];
    case 'company-update': return [
      { kicker: 'Company update', headline: `What is changing at [[brand.name]]`, intro: `${greet} we want to share a few changes and what they mean for you.`, cta: 'Read the update', subject: 'An update from [[brand.name]]', preheader: 'What is changing and what it means for you.', items: pack.services },
      { kicker: 'From the team', headline: 'A note from the team', intro: `${greet} a quick round-up of what our team has been working on.`, cta: 'Get in touch', subject: 'A note from the [[brand.name]] team', preheader: 'What we have been working on.', items: pack.services.slice(1) },
    ][variant % 2];
    case 'announcement': return [
      { kicker: 'Announcement', headline: `Introducing our ${pack.launch.name.toLowerCase()}`, intro: `${greet} ${pack.launch.promise}`, cta: 'Find out more', subject: `Introducing our ${pack.launch.name.toLowerCase()}`, preheader: pack.launch.promise, items: pack.services },
      { kicker: 'Important', headline: 'An important update to how we work', intro: `${greet} please take a moment to read about a change to our service.`, cta: 'See the details', subject: 'An important update from [[brand.name]]', preheader: 'A change to our service, explained.', items: pack.steps },
    ][variant % 2];
    case 'offer': return [
      { kicker: 'Limited offer', headline: 'Something for our regulars', intro: `${greet} a thank-you for choosing us. The details of this offer are below.`, cta: 'Claim the offer', subject: 'A thank-you offer for {{contact.first_name | you}}', preheader: 'See the offer and its terms inside.', items: pack.products },
      { kicker: 'This season', headline: `Seasonal favourites from our ${pack.offering}`, intro: `${greet} a few favourites, with an offer for subscribers.`, cta: 'Shop the selection', subject: 'Seasonal favourites, chosen for you', preheader: 'A selection with an offer for subscribers.', items: pack.products.slice(1) },
      { kicker: 'Members only', headline: 'An offer just for subscribers', intro: `${greet} subscribers hear about this first. Terms are shown below.`, cta: 'See the offer', subject: 'Subscribers hear about this first', preheader: 'An offer for subscribers, with terms inside.', items: pack.services },
    ][variant % 3];
    case 'launch': return [
      { kicker: 'New', headline: `Meet our ${pack.launch.name.toLowerCase()}`, intro: pack.launch.promise, cta: 'Take a look', subject: `New: ${pack.launch.name}`, preheader: pack.launch.promise, items: pack.services },
      { kicker: 'Now available', headline: `${pack.launch.name} is here`, intro: `${greet} ${pack.launch.promise}`, cta: 'Try it now', subject: `${pack.launch.name} is now available`, preheader: 'Here is what it does and how to start.', items: pack.steps },
    ][variant % 2];
    case 'event': return [
      { kicker: pack.event.format, headline: `You are invited: ${pack.event.name.toLowerCase()}`, intro: `${greet} join us for ${pack.event.topic}.`, cta: 'Save my place', subject: `You are invited: ${pack.event.name}`, preheader: `Join us for ${pack.event.topic}.`, items: pack.steps },
      { kicker: 'Reminder', headline: `${pack.event.name}: see you there`, intro: `${greet} a reminder about the details, and how to get there.`, cta: 'Add to my calendar', subject: `Reminder: ${pack.event.name}`, preheader: 'Details, directions and what to bring.', items: pack.tips.map(tip => ({ title: tip, body: '' })) },
      { kicker: 'Thank you', headline: 'Thank you for joining us', intro: `${greet} thank you for coming to ${pack.event.name.toLowerCase()}. Here are the follow-up resources.`, cta: 'Get the resources', subject: `Thank you for joining ${pack.event.name}`, preheader: 'Resources and next steps from the event.', items: pack.articles },
    ][variant % 3];
    case 'onboarding': return [
      { kicker: 'Welcome', headline: 'Welcome, {{contact.first_name | friend}}', intro: `We are glad you are here. Here is how to get the most from our ${pack.offering}.`, cta: 'Get started', subject: 'Welcome to [[brand.name]], {{contact.first_name | there}}', preheader: 'Three steps to get started.', items: pack.steps },
      { kicker: 'Getting started', headline: 'Your first week with us', intro: `${greet} a few things our ${pack.audience} find most useful early on.`, cta: 'See what is next', subject: 'Your first week with [[brand.name]]', preheader: 'Tips for getting started.', items: pack.services },
    ][variant % 2];
    case 'retention': return [
      { kicker: 'We miss you', headline: 'It has been a while', intro: `${greet} we would love to see you again. Here is what is new since your last visit.`, cta: 'Come back and see', subject: 'It has been a while, {{contact.first_name | friend}}', preheader: 'Here is what is new since your last visit.', items: pack.services },
      { kicker: 'Thank you', headline: 'Thank you for being with us', intro: `${greet} a thank-you for choosing us, and a few ways to get more from your time with us.`, cta: 'Explore more', subject: 'Thank you from [[brand.name]]', preheader: 'A few ways to get more from your time with us.', items: pack.products },
    ][variant % 2];
    case 'lead-nurture': return [
      { kicker: 'Free guide', headline: pack.magnet.name, intro: `${greet} ${pack.magnet.promise}`, cta: 'Download the guide', subject: pack.magnet.name, preheader: pack.magnet.promise, items: pack.articles },
      { kicker: 'Next step', headline: 'Questions people ask before they start', intro: `${greet} here are answers to the questions we hear most often.`, cta: pack.booking, subject: 'Questions people ask before they start', preheader: 'Straight answers to common questions.', items: pack.faq.map(item => ({ title: item.q, body: item.a })) },
    ][variant % 2];
    case 'sales-follow-up': return [
      { kicker: 'Following up', headline: `Thank you for your time, {{contact.first_name | there}}`, intro: `It was good to speak with you. Here is a summary and the next steps we discussed.`, cta: 'Reply with questions', subject: 'Following up on our conversation', preheader: 'A summary and next steps.', items: pack.steps },
      { kicker: 'Your proposal', headline: 'Your proposal is ready', intro: `${greet} as promised, here is what we recommend and how we would work together.`, cta: 'Review the proposal', subject: 'Your proposal from [[brand.name]]', preheader: 'What we recommend and how we would work together.', items: pack.products },
    ][variant % 2];
    case 'transactional': return [
      { kicker: 'Confirmation', headline: 'Thank you, your booking is confirmed', intro: `${greet} here are the details of your ${pack.meeting}. Keep this email for reference.`, cta: 'Manage my booking', subject: `Your ${pack.meeting} is confirmed`, preheader: 'Details and how to make changes.', items: pack.steps },
      { kicker: 'Receipt', headline: 'Your receipt', intro: `${greet} thank you. Here is a summary of your purchase.`, cta: 'View my account', subject: 'Your receipt from [[brand.name]]', preheader: 'A summary of your purchase.', items: pack.products },
    ][variant % 2];
  }
}

type Ctx = { pack: IndustryPack; copy: Copy; art: number };
type Block = { id: string; render: (ctx: Ctx) => string };

const kicker = (value: string, align = 'left', color = '[[brand.primary]]', padding = '28px 32px 0') => text(e(value.toUpperCase()), { size: 12, color, weight: 700, align, padding });
const cta = (ctx: Ctx, align: 'left' | 'center' = 'left', padding?: string) => button(e(ctx.copy.cta), '[[brand.website]]', { align, padding });
const items = (ctx: Ctx, count: number) => ctx.copy.items.filter(item => item.title).slice(0, count);

/* ── Headers ── */
const headers: Block[] = [
  { id: 'header:logo-left', render: () => section(column('[[brand.logo_block]]', { width: '60%', padding: '24px 0 20px 32px', align: 'middle' }) + column(text('[[brand.name]]', { size: 13, color: muted, align: 'right', padding: '0 32px 0 0' }), { width: '40%', padding: '24px 0 20px', align: 'middle' })) },
  { id: 'header:logo-center', render: () => section(column(`${spacer(24)}[[brand.logo_block_center]]${spacer(20)}`)) },
  { id: 'header:dark-band', render: () => section(column(`${spacer(22)}[[brand.logo_block_center]]${spacer(18)}`), { background: '[[brand.text]]' }) },
  { id: 'header:nav-links', render: () => section(column('[[brand.logo_block]]', { width: '45%', padding: '22px 0 18px 32px', align: 'middle' })
    + column(text(`<a href="[[brand.website]]" style="color:[[brand.text]];text-decoration:none">Website</a> &nbsp;·&nbsp; <a href="[[brand.website]]" style="color:[[brand.text]];text-decoration:none">Contact</a>`, { size: 13, align: 'right', padding: '0 32px 0 0' }), { width: '55%', padding: '22px 0 18px', align: 'middle' })) },
  { id: 'header:accent-bar', render: () => section(column(divider('0', '[[brand.primary]]').replace('border-width="1px"', 'border-width="6px"')), { padding: '0' }) + section(column('[[brand.logo_block]]', { padding: '20px 0 12px 32px' })) },
];

/* ── Heroes ── */
const heroes: Block[] = [
  { id: 'hero:banner', render: ctx => section(column(image(heroArt(ctx.art, 600, 260), 'Illustration in brand colours'))) + section(column(kicker(ctx.copy.kicker) + heading(e(ctx.copy.headline), 30, { padding: '6px 32px 8px' }) + text(e(ctx.copy.intro), { size: 16 }))) },
  { id: 'hero:dark', render: ctx => section(column(kicker(ctx.copy.kicker, 'center', '[[brand.accent]]', '32px 32px 0') + heading(e(ctx.copy.headline), 34, { align: 'center', color: '#ffffff', padding: '8px 40px' }) + text(e(ctx.copy.intro), { size: 16, align: 'center', color: '#e5e7eb', padding: '0 48px 20px' }) + image(heroArt(ctx.art + 1, 600, 220), 'Illustration in brand colours')), { background: '[[brand.text]]' }) },
  { id: 'hero:text', render: ctx => section(column(heading(e(ctx.copy.headline), 32, { padding: '36px 32px 8px' }) + text(e(ctx.copy.intro), { size: 17, padding: '0 32px 20px', lineHeight: '1.7' }))) },
  { id: 'hero:split', render: ctx => section(column(kicker(ctx.copy.kicker) + heading(e(ctx.copy.headline), 26, { padding: '6px 16px 8px 32px' }) + text(e(ctx.copy.intro), { size: 15, padding: '0 16px 16px 32px' }), { width: '55%', align: 'middle' })
    + column(image(thumb(ctx.art, 240, 240), 'Illustration in brand colours', { padding: '24px 32px 24px 0', radius: '12px' }), { width: '45%', align: 'middle' })) },
  { id: 'hero:editorial', render: ctx => section(column(kicker(ctx.copy.kicker, 'center') + heading(e(ctx.copy.headline), 30, { align: 'center', padding: '8px 48px' }) + divider('8px 220px', '[[brand.primary]]') + text(e(ctx.copy.intro), { size: 16, align: 'center', padding: '8px 56px 24px', lineHeight: '1.75' }))) },
  { id: 'hero:centered-image', render: ctx => section(column(image(badge(ctx.pack.label[0], true, 96), 'Brand mark', { width: 96, padding: '32px 0 8px' }) + heading(e(ctx.copy.headline), 28, { align: 'center', padding: '8px 48px 6px' }) + text(e(ctx.copy.intro), { size: 15, align: 'center', padding: '0 56px 20px' }))) },
  { id: 'hero:minimal', render: ctx => section(column(kicker(ctx.copy.kicker, 'left', muted, '24px 32px 0') + heading(e(ctx.copy.headline), 22, { padding: '4px 32px 4px' }) + text(e(ctx.copy.intro), { size: 15, padding: '0 32px 12px' }))) },
  { id: 'hero:card', render: ctx => section(column(kicker(ctx.copy.kicker, 'left', '[[brand.primary]]', '24px 28px 0') + heading(e(ctx.copy.headline), 28, { padding: '6px 28px 6px' }) + text(e(ctx.copy.intro), { size: 15, padding: '0 28px 8px' }) + cta(ctx, 'left', '8px 28px 24px'), { background: '[[brand.background]]', radius: '14px' }), { padding: '24px 32px' }) },
];

/* ── Intros ── */
const intros: Block[] = [
  { id: 'intro:letter', render: ctx => section(column(text('Dear {{contact.first_name | reader}},', { size: 16, padding: '20px 40px 4px' }) + text(e(`Thank you for reading. ${ctx.copy.intro.replace(/^Hi [^,]+, /, '')}`), { size: 16, padding: '4px 40px 8px', lineHeight: '1.8' }))) },
  { id: 'intro:tips', render: ctx => section(column(heading('Quick tips', 18, { padding: '20px 32px 4px' }) + text(ctx.pack.tips.map(tip => `✓&nbsp; ${e(tip)}`).join('<br>'), { size: 15, lineHeight: '2' }))) },
];

/* ── Content blocks ── */
const content: Block[] = [
  { id: 'articles:thumb-list', render: ctx => items(ctx, 3).map((item, n) => section(column(image(thumb(n, 240, 170), e(item.title), { radius: '8px' }), { width: '36%', padding: '12px 0 12px 32px' })
    + column(heading(e(item.title), 18, { padding: '12px 32px 2px 20px' }) + text(e(item.body), { size: 14, padding: '2px 32px 4px 20px' }) + text('<a href="[[brand.website]]" style="font-weight:600;text-decoration:none">Read more →</a>', { size: 14, padding: '2px 32px 12px 20px' }), { width: '64%' }))).join('') },
  { id: 'articles:stacked', render: ctx => items(ctx, 2).map((item, n) => section(column(image(heroArt(ctx.art + n + 2, 536, 220), e(item.title), { padding: '16px 32px 0', radius: '10px' }) + heading(e(item.title), 20, { padding: '14px 32px 2px' }) + text(e(item.body), { size: 15, padding: '2px 32px 12px' })))).join('') },
  { id: 'articles:numbered', render: ctx => section(column(items(ctx, 5).map((item, n) => text(`<span style="display:inline-block;width:30px;color:[[brand.primary]];font-weight:700">${String(n + 1).padStart(2, '0')}</span><a href="[[brand.website]]" style="color:[[brand.text]];text-decoration:none;font-weight:600">${e(item.title)}</a>`, { size: 16, padding: '10px 32px' })).join('') + divider('16px 32px 4px')), { padding: '12px 0' }) },
  { id: 'articles:grid', render: ctx => {
    const cells = items(ctx, 4).map((item, n) => column(image(thumb(n + 1, 250, 170), e(item.title), { padding: '16px 10px 6px', radius: '8px' }) + text(`<strong>${e(item.title)}</strong><br><span style="color:${muted};font-size:13px">${e(item.body)}</span>`, { size: 15, padding: '0 10px 12px' })));
    return [0, 2].map(i => section(cells.slice(i, i + 2).join(''), { padding: '0 22px' })).join('');
  } },
  { id: 'articles:feature', render: ctx => {
    const [lead, ...rest] = items(ctx, 4);
    return section(column(image(heroArt(ctx.art + 3, 536, 240), e(lead.title), { padding: '20px 32px 0', radius: '12px' }) + heading(e(lead.title), 22, { padding: '14px 32px 2px' }) + text(e(lead.body), { size: 15 })
      + divider('12px 32px') + text(rest.map(item => `<a href="[[brand.website]]" style="color:[[brand.text]];font-weight:600;text-decoration:none">${e(item.title)} →</a>`).join('<br>'), { size: 15, lineHeight: '2' })));
  } },
  { id: 'features:icons', render: ctx => section(items(ctx, 3).map((item, n) => column(image(badge(String(n + 1)), e(item.title), { width: 44, padding: '24px 0 6px' }) + heading(e(item.title), 16, { align: 'center', padding: '4px 12px 0' }) + text(e(item.body), { size: 14, align: 'center', padding: '4px 12px 16px' }))).join(''), { padding: '0 12px' }) },
  { id: 'features:checklist', render: ctx => section(column(heading('What this includes', 20, { padding: '20px 32px 4px' }) + items(ctx, 4).map(item => text(`<span style="color:[[brand.primary]];font-weight:700">✓</span>&nbsp; <strong>${e(item.title)}</strong>${item.body ? ` — ${e(item.body)}` : ''}`, { size: 15, padding: '6px 32px' })).join('') + spacer(12))) },
  { id: 'features:image-side', render: ctx => section(column(image(thumb(ctx.art + 2, 240, 300), 'Illustration in brand colours', { padding: '20px 0 20px 32px', radius: '10px' }), { width: '42%', align: 'middle' })
    + column(items(ctx, 3).map(item => text(`<strong>${e(item.title)}</strong><br>${e(item.body)}`, { size: 14, padding: '8px 32px 8px 20px' })).join(''), { width: '58%', align: 'middle' })) },
  { id: 'products:grid', render: ctx => {
    const cells = ctx.pack.products.map((item, n) => column(image(thumb(n, 250, 200), e(item.title), { padding: '16px 10px 6px', radius: '8px' }) + text(`<strong>${e(item.title)}</strong><br>${ph('£00', 'Set your real price')}<br><span style="color:${muted};font-size:13px">${e(item.body)}</span>`, { size: 15, align: 'center', padding: '0 10px 12px' })));
    return [0, 2].map(i => section(cells.slice(i, i + 2).join(''), { padding: '0 22px' })).join('');
  } },
  { id: 'products:row', render: ctx => section(ctx.pack.products.slice(0, 3).map((item, n) => column(image(thumb(n + 1, 170, 170), e(item.title), { padding: '16px 8px 6px', radius: '50%' }) + text(`<strong>${e(item.title)}</strong><br>${ph('£00', 'Set your real price')}`, { size: 14, align: 'center', padding: '0 8px 14px' }))).join(''), { padding: '0 16px' }) },
  { id: 'products:spotlight', render: ctx => section(column(image(thumb(2, 520, 300), e(ctx.pack.products[0].title), { padding: '20px 40px 8px', radius: '12px' }) + heading(e(ctx.pack.products[0].title), 24, { align: 'center', padding: '8px 32px 0' })
    + text(`${e(ctx.pack.products[0].body)}<br><strong>${ph('£00', 'Set your real price')}</strong>`, { size: 16, align: 'center' }) + cta(ctx, 'center'))) },
  { id: 'offer:code', render: () => section(column(text(`<span style="display:inline-block;border:2px dashed [[brand.primary]];padding:10px 24px;border-radius:6px;letter-spacing:3px;font-weight:700;color:[[brand.primary]]">${ph('YOURCODE', 'Your real offer code')}</span>`, { size: 20, align: 'center', padding: '20px 32px 6px' })
    + text(ph('Describe the offer, who it is for and when it ends.', 'Your real offer terms and end date'), { size: 13, align: 'center', color: muted, padding: '0 32px 12px' }))) },
  { id: 'offer:banner', render: () => section(column(heading(ph('Your offer headline', 'The real offer, e.g. the discount and what it applies to'), 30, { align: 'center', color: '#ffffff', padding: '28px 32px 4px' }) + text(ph('Offer terms and end date.', 'Your real offer terms and end date'), { size: 14, align: 'center', color: '#f1f5f9', padding: '0 32px 24px' })), { background: '[[brand.primary]]' }) },
  { id: 'offer:ticket', render: ctx => section(column(heading(ph('Your offer', 'The real offer'), 22, { padding: '20px 20px 2px 28px' }) + text(ph('Who it is for and when it ends.', 'Your real offer terms and end date'), { size: 13, color: muted, padding: '0 20px 20px 28px' }), { width: '62%', background: '[[brand.background]]', align: 'middle' })
    + column(text(`<strong style="letter-spacing:2px">${ph('YOURCODE', 'Your real offer code')}</strong>`, { size: 18, align: 'center', padding: '20px 12px' }) + cta(ctx, 'center', '0 12px 20px'), { width: '38%', background: '[[brand.surface]]', align: 'middle' }), { padding: '16px 32px' }) },
  { id: 'event:table', render: ctx => section(column(heading(e(ctx.pack.event.name), 20, { padding: '20px 32px 4px' }) + rows([['Date', ph('Date', 'Set the real date')], ['Time', ph('Start and end time', 'Set the real time')], ['Where', ph('Venue or online link', 'Set the real venue or joining details')], ['Format', e(ctx.pack.event.format)]], { bold: true })), { padding: '4px 0 8px' }) },
  { id: 'event:date-card', render: ctx => section(column(text(`<span style="font-size:12px;letter-spacing:2px">${ph('MON', 'Month')}</span><br><span style="font-size:36px;font-weight:700">${ph('00', 'Day')}</span>`, { size: 14, align: 'center', color: '#ffffff', padding: '22px 8px' }), { width: '26%', background: '[[brand.primary]]', align: 'middle' })
    + column(heading(e(ctx.pack.event.name), 18, { padding: '16px 24px 2px' }) + text(`${e(ctx.pack.event.format)} · ${ph('Venue or online', 'Set the real venue or joining details')}<br>${ph('Start time', 'Set the real time')}`, { size: 14, padding: '2px 24px 16px' }), { width: '74%', background: '[[brand.background]]', align: 'middle' }), { padding: '16px 32px' }) },
  { id: 'event:agenda', render: ctx => section(column(heading('Running order', 18, { padding: '20px 32px 4px' }) + rows(ctx.pack.steps.map((step, n): [string, string] => [ph(`Time ${n + 1}`, 'Set the real time'), e(step.title)])) + spacer(8))) },
  { id: 'quote:center', render: () => section(column(text(`“${ph('A short quote from a real customer, used with permission.', 'Replace with a real customer quote you have permission to use')}”`, { size: 19, heading: true, align: 'center', padding: '24px 48px 6px', lineHeight: '1.5' })
    + text(ph('Customer name, role', 'Name and role of the customer quoted'), { size: 13, align: 'center', color: muted, padding: '0 48px 24px' }))) },
  { id: 'quote:card', render: () => section(column(text(`<span style="font-size:40px;line-height:1;color:[[brand.primary]]">“</span><br>${ph('A short quote from a real customer, used with permission.', 'Replace with a real customer quote you have permission to use')}`, { size: 17, heading: true, padding: '20px 28px 6px', lineHeight: '1.5' })
    + text(ph('Customer name, role', 'Name and role of the customer quoted'), { size: 13, color: muted, padding: '0 28px 20px' }), { background: '[[brand.background]]', radius: '12px' }), { padding: '16px 32px' }) },
  { id: 'stats:band', render: () => section(['Figure one', 'Figure two', 'Figure three'].map(label => column(heading(ph('00', 'A figure you can verify'), 28, { align: 'center', color: '[[brand.primary]]', padding: '18px 8px 0' }) + text(e(label), { size: 13, align: 'center', color: muted, padding: '0 8px 18px' }))).join(''), { background: '[[brand.background]]', padding: '4px 0' }) },
  { id: 'stats:rows', render: () => section(column(heading('By the numbers', 18, { padding: '20px 32px 4px' }) + rows([['What you measured', ph('00', 'A figure you can verify')], ['Another measure', ph('00', 'A figure you can verify')]], { bold: true }) + spacer(8))) },
  { id: 'steps:vertical', render: ctx => ctx.pack.steps.map((step, n) => section(column(image(badge(String(n + 1)), `Step ${n + 1}`, { width: 40, padding: '14px 0 0 32px', align: 'left' }), { width: '18%' })
    + column(heading(e(step.title), 17, { padding: '14px 32px 0 0' }) + text(e(step.body), { size: 14, padding: '2px 32px 10px 0' }), { width: '82%' }))).join('') },
  { id: 'steps:row', render: ctx => section(ctx.pack.steps.map((step, n) => column(text(`<span style="display:inline-block;width:34px;height:34px;line-height:34px;border-radius:17px;border:2px solid [[brand.primary]];color:[[brand.primary]];font-weight:700">${n + 1}</span>`, { size: 15, align: 'center', padding: '20px 8px 4px' })
    + heading(e(step.title), 15, { align: 'center', padding: '4px 10px 0' }) + text(e(step.body), { size: 13, align: 'center', padding: '2px 10px 16px' }))).join(''), { padding: '0 12px' }) },
  { id: 'faq:list', render: ctx => section(column(heading('Common questions', 20, { padding: '20px 32px 4px' }) + ctx.pack.faq.map(item => text(`<strong>${e(item.q)}</strong><br>${e(item.a)}`, { size: 14, padding: '8px 32px' })).join('') + spacer(8))) },
  { id: 'video:thumb', render: ctx => section(column(image(heroArt(ctx.art + 4, 536, 300, '▶'), 'Video thumbnail. Opens the video on our website', { href: '[[brand.website]]', padding: '20px 32px 6px', radius: '10px' })
    + text(`${ph('Video title and length', 'Name and length of a video you host')} · <a href="[[brand.website]]" style="font-weight:600">Watch on our website</a>`, { size: 13, align: 'center', color: muted, padding: '0 32px 16px' }))) },
  { id: 'features:two-col', render: ctx => section(items(ctx, 2).map(item => column(heading(e(item.title), 17, { padding: '18px 16px 2px 32px' }) + text(e(item.body), { size: 14, padding: '2px 16px 16px 32px' }), { width: '50%' })).join(''), { padding: '0 0 8px' }) },
  { id: 'articles:text-columns', render: ctx => section(items(ctx, 2).map(item => column(divider('16px 16px 8px 32px', '[[brand.primary]]') + heading(e(item.title), 16, { padding: '4px 16px 2px 32px' }) + text(e(item.body), { size: 14, padding: '2px 16px 8px 32px' }) + text('<a href="[[brand.website]]" style="font-weight:600">Read →</a>', { size: 14, padding: '0 16px 16px 32px' }), { width: '50%' })).join('')) },
  { id: 'social:follow', render: () => section(column(heading('Follow along', 16, { align: 'center', padding: '20px 32px 4px' }) + text('Behind the scenes, news and ideas between emails.', { size: 14, align: 'center', color: muted, padding: '0 32px 4px' }) + '[[brand.social]]' + spacer(16))) },
  { id: 'proposal:summary', render: () => section(column(heading('Proposal summary', 16, { padding: '20px 32px 4px' }) + rows([['Scope', ph('What is included', 'The agreed scope')], ['Term', ph('Length of engagement', 'The agreed term')], ['Investment', ph('£0', 'Your quoted price')], ['Valid until', ph('Date', 'Quote expiry date')]], { bold: true }))) },
  { id: 'meeting:notes', render: () => section(column(heading('What we discussed', 16, { padding: '16px 16px 2px 32px' }) + text(ph('• Point one<br>• Point two<br>• Point three', 'Notes from the real conversation'), { size: 14, padding: '4px 16px 12px 32px', lineHeight: '1.9' }), { width: '50%' })
    + column(heading('What we agreed', 16, { padding: '16px 32px 2px 16px' }) + text(ph('• Decision one<br>• Decision two', 'What was actually agreed'), { size: 14, padding: '4px 32px 12px 16px', lineHeight: '1.9' }), { width: '50%' }), { background: '[[brand.background]]', padding: '8px 0' }) },
  { id: 'actions:table', render: () => section(column(heading('Next steps', 16, { padding: '20px 32px 4px' }) + rows([[ph('Action', 'A real next step'), ph('Owner · due date', 'Who and when')], [ph('Action', 'A real next step'), ph('Owner · due date', 'Who and when')]]))) },
  { id: 'tx:status', render: () => section(['Received', 'In progress', 'Complete'].map((label, n) => column(text(`<span style="display:inline-block;width:14px;height:14px;border-radius:7px;background:${n === 0 ? '[[brand.primary]]' : '#d1d5db'}"></span><br>${label}`, { size: 13, align: 'center', padding: '20px 4px 16px' }))).join('')) },
  { id: 'tx:notice', render: () => section(column(text(`<strong>Good to know</strong><br>${ph('Anything the customer must know about this transaction.', 'Account or service information')}`, { size: 14, padding: '16px 24px' }), { background: '[[brand.background]]', radius: '10px' }), { padding: '8px 32px' }) },
  { id: 'tx:receipt', render: ctx => section(column(heading('Summary', 16, { padding: '20px 32px 4px' }) + rows(ctx.pack.products.slice(0, 2).map((item): [string, string] => [e(item.title), ph('£0.00', 'Line amount from your system')])) + rows([['Total', ph('£0.00', 'Total from your system')]], { bold: true }) + text(`Reference: ${ph('REF-0000', 'Order or booking reference')}`, { size: 13, color: muted }))) },
  { id: 'tx:details', render: ctx => section(column(heading(`Your ${e(ctx.pack.meeting)}`, 16, { padding: '20px 32px 4px' }) + rows([['When', ph('Date and time', 'From your booking system')], ['Where', ph('Address or online link', 'From your booking system')], ['Reference', ph('REF-0000', 'Booking reference')]], { bold: true })), { padding: '0 0 8px' }) },
];

/* ── Calls to action and sign-offs ── */
const closers: Block[] = [
  { id: 'cta:left', render: ctx => section(column(cta(ctx) + spacer(8))) },
  { id: 'cta:band', render: ctx => section(column(heading('Ready when you are', 22, { align: 'center', color: '#ffffff', padding: '28px 32px 4px' }) + button(e(ctx.copy.cta), '[[brand.website]]', { align: 'center', background: '#ffffff', color: '[[brand.text]]', padding: '12px 32px 28px' })), { background: '[[brand.primary]]' }) },
  { id: 'cta:double', render: ctx => section(column(button(e(ctx.copy.cta), '[[brand.website]]', { align: 'right', padding: '20px 8px 20px 32px' }), { width: '55%' }) + column(text(`<a href="[[brand.website]]" style="font-weight:600">${e(ctx.pack.booking)} →</a>`, { size: 15, padding: '30px 32px 20px 8px' }), { width: '45%' })) },
  { id: 'cta:text-link', render: ctx => section(column(text(`<a href="[[brand.website]]" style="font-weight:700;font-size:16px">${e(ctx.copy.cta)} →</a>`, { size: 16, padding: '16px 32px 24px' }))) },
  { id: 'cta:card', render: ctx => section(column(heading(e(ctx.pack.booking), 20, { align: 'center', padding: '24px 28px 4px' }) + text(`Reply to this email or use the button below. A member of our team will get back to you.`, { size: 14, align: 'center', padding: '0 28px' }) + cta(ctx, 'center', '14px 28px 24px'), { background: '[[brand.background]]', radius: '12px' }), { padding: '16px 32px 24px' }) },
  { id: 'signoff:personal', render: () => section(column(text(`Best wishes,<br><strong>${ph('Your name', 'Who this email is from')}</strong><br><span style="color:${muted}">${ph('Your role', 'Their role')}, [[brand.name]]</span>`, { size: 15, padding: '12px 32px 24px' }))) },
  { id: 'signoff:team', render: () => section(column(text('Warm regards,<br>The [[brand.name]] team', { size: 15, padding: '12px 32px 24px' }))) },
];

const footers: Block[] = [
  { id: 'footer:standard', render: () => footer() },
  { id: 'footer:compact', render: () => section(column(`<mj-text css-class="ov-footer" font-family="[[brand.body_font]]" font-size="12px" line-height="1.6" color="[[brand.muted]]" align="center" padding="20px 40px 28px">{{workspace.name}} · {{workspace.address}}<br><a href="{{unsubscribe_url}}" style="color:[[brand.muted]]">Unsubscribe</a> · <a href="{{workspace.website}}" style="color:[[brand.muted]]">Website</a></mj-text>`), { background: '[[brand.background]]' }) },
];
const transactionalFooter: Block = { id: 'footer:transactional', render: () => footer({ transactional: true }) };

const byId = new Map([...headers, ...heroes, ...intros, ...content, ...closers, ...footers, transactionalFooter].map(block => [block.id, block]));
const ids = (prefix: string, list: Block[]) => list.filter(block => block.id.startsWith(prefix)).map(block => block.id);
const opt = (list: string[]) => ['', ...list];

const H = headers.map(block => block.id);
const F = footers.map(block => block.id);
const heroIds = heroes.map(block => block.id);
const CTA = ids('cta:', closers);

/** Body recipes: ordered slots, each a list of allowed block ids ('' = leave the slot out). */
const recipes: Record<EmailUseCase, string[][][]> = {
  'editorial-newsletter': [
    [['hero:editorial', 'hero:text', 'hero:banner', 'hero:minimal'], opt(['intro:letter']), ids('articles:', content), opt(['quote:center', 'stats:band', 'video:thumb', 'social:follow']), CTA],
    [['hero:dark', 'hero:split', 'hero:card', 'hero:centered-image'], ['articles:numbered', 'articles:grid', 'articles:feature', 'articles:text-columns'], opt(['intro:tips', 'features:image-side']), opt(['signoff:personal', 'signoff:team']), CTA],
  ],
  'company-update': [
    [heroIds, ['intro:letter', 'intro:tips', ''], ['features:icons', 'features:checklist', 'features:image-side', 'features:two-col'], opt(['quote:card', 'stats:rows']), ['signoff:personal', 'signoff:team']],
    [['hero:text', 'hero:editorial', 'hero:minimal'], ['steps:vertical', 'steps:row'], opt(['faq:list', 'video:thumb', 'social:follow']), CTA],
  ],
  announcement: [
    [['hero:banner', 'hero:dark', 'hero:split', 'hero:centered-image'], ['features:icons', 'features:image-side', 'steps:row', 'features:two-col'], opt(['video:thumb', 'quote:center']), CTA],
    [['hero:text', 'hero:card', 'hero:minimal'], ['features:checklist', 'steps:vertical'], opt(['faq:list', 'tx:notice']), ['signoff:personal', 'signoff:team', 'cta:card']],
    [['hero:editorial'], ['intro:letter'], ['articles:text-columns', 'features:two-col'], ['cta:text-link', 'signoff:personal']],
  ],
  offer: [
    [['hero:banner', 'hero:dark', 'hero:centered-image'], ['offer:code', 'offer:banner', 'offer:ticket'], ['products:grid', 'products:row', 'products:spotlight'], opt(['quote:card']), CTA],
    [['hero:split', 'hero:text', 'hero:card'], ['products:spotlight', 'products:row'], ['offer:ticket', 'offer:code', 'offer:banner'], opt(['features:checklist', 'stats:band']), CTA],
    [['offer:banner'], ['hero:text', 'hero:editorial', 'hero:minimal'], ['products:grid', 'features:icons', 'features:two-col'], opt(['faq:list', 'quote:center']), CTA],
  ],
  launch: [
    [['hero:dark', 'hero:banner', 'hero:split', 'hero:centered-image'], ['features:icons', 'features:image-side', 'features:two-col'], opt(['video:thumb', 'stats:band']), opt(['quote:center', 'quote:card']), CTA],
    [['hero:card', 'hero:text', 'hero:minimal'], ['steps:row', 'steps:vertical'], ['products:spotlight', 'features:checklist'], opt(['social:follow']), CTA],
  ],
  event: [
    [['hero:banner', 'hero:dark', 'hero:split', 'hero:centered-image'], ['event:table', 'event:date-card'], opt(['event:agenda', 'features:icons']), opt(['quote:center']), CTA],
    [['hero:text', 'hero:card', 'hero:minimal'], ['event:date-card', 'event:table'], ['intro:tips', 'faq:list', 'event:agenda'], CTA],
    [['hero:editorial', 'hero:text'], ['articles:thumb-list', 'articles:numbered', 'articles:stacked', 'articles:text-columns'], opt(['video:thumb', 'social:follow']), ['signoff:personal', 'cta:card']],
  ],
  onboarding: [
    [['hero:banner', 'hero:text', 'hero:split', 'hero:centered-image'], ['steps:vertical', 'steps:row'], opt(['intro:tips', 'video:thumb', 'faq:list']), CTA, opt(['signoff:personal', 'signoff:team'])],
    [['hero:card', 'hero:editorial', 'hero:minimal'], ['features:icons', 'features:checklist', 'features:two-col'], opt(['faq:list', 'social:follow']), ['cta:card', 'cta:left', 'cta:text-link']],
  ],
  retention: [
    [['hero:text', 'hero:banner', 'hero:dark', 'hero:minimal'], ['features:image-side', 'features:icons', 'features:two-col'], opt(['offer:code', 'offer:ticket']), CTA],
    [['hero:card', 'hero:split', 'hero:centered-image'], ['products:row', 'products:grid', 'products:spotlight'], opt(['quote:card', 'social:follow']), ['signoff:personal', 'cta:card', 'cta:text-link']],
  ],
  'lead-nurture': [
    [['hero:split', 'hero:banner', 'hero:centered-image'], ['features:checklist', 'articles:thumb-list', 'articles:text-columns'], opt(['quote:center', 'stats:rows']), CTA],
    [['hero:text', 'hero:editorial', 'hero:minimal'], ['faq:list', 'steps:row'], opt(['video:thumb', 'quote:card']), ['cta:card', 'cta:double', 'cta:text-link']],
    [['hero:card', 'hero:dark'], ['articles:feature', 'articles:grid'], ['intro:tips'], ['signoff:personal', 'cta:double']],
  ],
  'sales-follow-up': [
    [['hero:text', 'hero:minimal'], ['meeting:notes', 'steps:vertical', 'features:checklist'], opt(['actions:table', 'event:table']), ['signoff:personal'], opt(['cta:left', 'cta:double', 'cta:text-link'])],
    [['hero:card', 'hero:text', 'hero:minimal'], ['proposal:summary', 'products:spotlight', 'features:image-side'], opt(['quote:card', 'faq:list', 'steps:row']), ['cta:double', 'cta:card', 'cta:text-link']],
  ],
  transactional: [
    [['hero:text', 'hero:card', 'hero:minimal'], ['tx:details', 'tx:status'], opt(['steps:vertical', 'intro:tips', 'tx:notice']), ['cta:left', 'cta:text-link']],
    [['hero:text', 'hero:split', 'hero:minimal'], ['tx:receipt'], opt(['tx:status', 'faq:list', 'tx:notice']), ['cta:left', 'signoff:team', 'cta:text-link']],
    [['hero:centered-image', 'hero:card'], ['tx:notice'], ['tx:details', 'tx:receipt'], opt(['features:checklist']), ['signoff:team', 'cta:text-link']],
  ],
};

export type CatalogueEmail = EmailTemplate & { signature: string[] };

const MIN_BODY_DISTANCE = 2;

function build(): CatalogueEmail[] {
  const accepted: CatalogueEmail[] = [];
  const bodies: string[][] = [];
  industryPacks.forEach((pack, industryIndex) => {
    for (const useCase of emailUseCases) {
      for (let variant = 0; variant < useCase.perIndustry; variant++) {
        const options = recipes[useCase.key];
        const seed = industryIndex * 131 + variant * 17 + useCase.key.length * 3;
        let choice: string[] | null = null;
        // Start from this slot's own recipe; fall back to the use case's other recipes before giving up.
        for (let offset = 0; offset < options.length && !choice; offset++) {
          const recipe = options[(variant + industryIndex + offset) % options.length];
          const slots: string[][] = [H, ...recipe, useCase.marketing ? F : [transactionalFooter.id]];
          choice = pickCombination(slots, seed, candidate => {
            const body = candidate.slice(1, -1).filter(Boolean);
            return bodies.every(other => signatureDistance(body, other) >= MIN_BODY_DISTANCE);
          });
        }
        if (!choice) continue; // honest shortfall: no structurally distinct layout left for this slot
        const signature = choice.filter(Boolean);
        const copy = copyFor(useCase.key, pack, variant);
        const ctx: Ctx = { pack, copy, art: industryIndex + variant };
        const mjml = email(signature.map(id => byId.get(id)!.render(ctx)).join(''));
        bodies.push(signature.slice(1, -1));
        const layout = signature.find(id => id.startsWith('hero:') || id.startsWith('offer:'))?.split(':')[1] ?? 'classic';
        accepted.push({
          key: `c-${pack.key}-${useCase.key}-${variant + 1}`,
          name: `${copy.headline.replace(/\{\{[^}]+\}\}|\[\[brand\.name\]\]/g, '').replace(/[,:]\s*$/, '').trim() || useCase.label} · ${pack.label}`,
          category: useCase.category, marketing: useCase.marketing, source: 'factory', industry: pack.key, useCase: useCase.key, layout,
          description: `${useCase.label} for ${pack.label.toLowerCase()}: ${signature.slice(1, -1).map(id => id.split(':')[0]).filter((part, index, list) => list.indexOf(part) === index).join(', ')}.`,
          tags: [useCase.label.toLowerCase(), pack.label.toLowerCase(), ...signature.slice(1, -1).map(id => id.replace(':', ' '))],
          subject: copy.subject, preheader: copy.preheader, mjml, signature,
        });
      }
    }
  });
  return accepted;
}

/** The composed catalogue: up to 25 templates per industry (11 use cases). */
export const catalogueEmails: CatalogueEmail[] = build();
export const emailIndustries = industryPacks.map(pack => ({ key: pack.key, label: pack.label }));

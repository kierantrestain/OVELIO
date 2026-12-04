// E-commerce, Customer retention and Sales templates (EML-30). Each has its own structure: cart and product blocks,
// rating and score scales, coupon and renewal panels, and plain one-to-one sales notes.
import type { EmailTemplate } from './shared';
import { badge, button, column, divider, email, footer, header, heading, heroArt, image, rows, section, spacer, svg, text, thumb } from './shared';

const muted = (value: string) => `<span style="color:[[brand.muted]]">${value}</span>`;
const link = (label: string, href = '[[brand.website]]') => `<a href="${href}" style="font-weight:600;text-decoration:none">${label}</a>`;

/** A product line: thumbnail, name with options, and price. */
const productLine = (variant: number, name: string, detail: string, price: string) => section(
  column(image(thumb(variant, 120, 120), `Product photo: ${name}`, { width: 88, padding: '12px 0 12px 32px', align: 'left', radius: '8px' }), { width: '28%', align: 'middle' })
  + column(text(`<strong>${name}</strong><br>${muted(detail)}`, { size: 14, padding: '12px 8px' }), { width: '47%', align: 'middle' })
  + column(text(`<strong>${price}</strong>`, { size: 15, align: 'right', padding: '12px 32px 12px 0' }), { width: '25%', align: 'middle' }),
);

/** A small product card for "you might also like" grids. */
const productCard = (variant: number, name: string, price: string) => column(image(thumb(variant, 170, 150), `Product photo: ${name}`, { padding: '16px 10px 6px', radius: '8px' })
  + text(`<strong>${name}</strong><br>${muted(price)}`, { size: 13, align: 'center', padding: '0 10px 4px' })
  + text(link('View →'), { size: 13, align: 'center', padding: '0 10px 16px' }));

const star = (filled: boolean) => svg(28, 28, `<path d='M14 2l3.5 7.6 8.3.9-6.2 5.6 1.8 8.2L14 20l-7.4 4.3 1.8-8.2L2.2 10.5l8.3-.9z' fill='${filled ? '#[[brand.accent_hex]]' : '#e5e7eb'}'/>`);

const signature = (name: string, role: string) => text(`${name}<br>${muted(`${role}, [[brand.name]]`)}`, { size: 15, padding: '8px 32px 28px' });

/** A 0–10 recommendation scale: each score is a link, so one click records the answer. */
const scoreScale = () => {
  const cell = (score: number) => `<td style="padding:2px"><a href="[[brand.website]]?nps=${score}" style="display:block;width:100%;padding:9px 0;border:1px solid #d1d5db;border-radius:6px;text-align:center;text-decoration:none;font-weight:700;color:[[brand.text]]">${score}</a></td>`;
  return `<mj-text font-family="[[brand.body_font]]" font-size="14px" line-height="1.4" color="[[brand.text]]" padding="8px 24px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed"><tr>${Array.from({ length: 11 }, (_, score) => cell(score)).join('')}</tr></table></mj-text>`
    + `<mj-text font-family="[[brand.body_font]]" font-size="12px" color="[[brand.muted]]" padding="6px 24px 8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td>0 · Not at all likely</td><td style="text-align:right">10 · Extremely likely</td></tr></table></mj-text>`;
};

/** A next-steps table with owner and due date columns. */
const actionTable = (items: [string, string, string][]) => `<mj-text font-family="[[brand.body_font]]" font-size="14px" line-height="1.5" color="[[brand.text]]" padding="4px 32px 8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">`
  + `<tr><th align="left" style="padding:8px 0;border-bottom:2px solid [[brand.primary]];font-size:12px;text-transform:uppercase;color:[[brand.muted]]">Action</th><th align="left" style="padding:8px 0;border-bottom:2px solid [[brand.primary]];font-size:12px;text-transform:uppercase;color:[[brand.muted]]">Owner</th><th align="right" style="padding:8px 0;border-bottom:2px solid [[brand.primary]];font-size:12px;text-transform:uppercase;color:[[brand.muted]]">Due</th></tr>`
  + items.map(([action, owner, due]) => `<tr><td style="padding:9px 8px 9px 0;border-bottom:1px solid #eef0f3">${action}</td><td style="padding:9px 8px 9px 0;border-bottom:1px solid #eef0f3">${owner}</td><td style="padding:9px 0;border-bottom:1px solid #eef0f3;text-align:right;white-space:nowrap">${due}</td></tr>`).join('')
  + `</table></mj-text>`;

export const lifecycleTemplates: EmailTemplate[] = [
  // ── E-commerce ──
  {
    key: 'ecom-abandoned-cart', name: 'Abandoned cart', category: 'E-commerce', marketing: true,
    description: 'Cart line items with a subtotal, a return-to-cart button and three reassurance points.',
    subject: '{{contact.first_name | You}}, your cart is saved', preheader: 'The items you picked are still waiting for you.',
    mjml: email(header('Your cart')
      + section(column(heading('You left something behind', 28, { padding: '28px 32px 6px' })
        + text('Hi {{contact.first_name | there}}, we saved the items in your cart so you can pick up where you left off. Stock is limited, so we cannot hold them for long.')))
      + productLine(0, 'Everyday tote, sand', 'Colour: sand · Qty 1', '<span data-ov-placeholder="required" data-ov-hint="Set your real price" data-ov-sample="£48.00">£48.00</span>')
      + productLine(2, 'Leather card holder', 'Colour: walnut · Qty 2', '<span data-ov-placeholder="required" data-ov-hint="Set your real price" data-ov-sample="£36.00">£36.00</span>')
      + section(column(rows([['Subtotal', '<span data-ov-placeholder="required" data-ov-hint="Basket subtotal" data-ov-sample="£84.00">£84.00</span>'], ['Delivery', '<span data-ov-placeholder="required" data-ov-hint="Your real delivery terms" data-ov-sample="Free over £50">Free over £50</span>']]) + rows([['Total', '<span data-ov-placeholder="required" data-ov-hint="Basket total" data-ov-sample="£84.00">£84.00</span>']], { bold: true })))
      + section(column(button('Return to my cart', '[[brand.website]]', { align: 'center' }) + text('Questions about sizing or delivery? Just reply to this email.', { size: 13, align: 'center', color: '[[brand.muted]]', padding: '0 48px 16px' })))
      + section([['✓', 'Free returns', '30 days to change your mind'], ['🔒', 'Secure checkout', 'Card, PayPal and Apple Pay'], ['☎', 'Real support', 'A person answers within a day']]
        .map(([glyph, title, body]) => column(image(badge(glyph, false, 40), title, { width: 40, padding: '20px 0 6px' }) + text(`<strong>${title}</strong><br>${muted(body)}`, { size: 13, align: 'center', padding: '0 10px 18px' }))).join(''), { background: '[[brand.background]]', padding: '0 12px' })
      + footer()),
  },
  {
    key: 'ecom-back-in-stock', name: 'Back in stock', category: 'E-commerce', marketing: true,
    description: 'A large product spotlight with a low-stock note and a three-product recommendation row.',
    subject: 'It is back: the item you asked about', preheader: 'Back in stock today, in limited numbers.',
    mjml: email(header('', { center: true })
      + section(column(text('<span style="background:[[brand.accent]];color:#111827;border-radius:999px;padding:5px 14px;font-weight:700;font-size:12px;letter-spacing:1px">BACK IN STOCK</span>', { align: 'center', padding: '8px 32px 12px' })
        + heading('Good news, {{contact.first_name | there}} — it is back', 28, { align: 'center', padding: '6px 32px 8px' })
        + text('You asked us to let you know. The Everyday tote is available again in all three colours.', { align: 'center', padding: '0 48px 16px' })
        + image(thumb(1, 520, 340), 'Product photo: Everyday tote', { padding: '0 40px', radius: '12px' })
        + heading('Everyday tote', 22, { align: 'center', padding: '20px 32px 0' })
        + text(`<strong><span data-ov-placeholder="required" data-ov-hint="Set your real price" data-ov-sample="£48.00">£48.00</span></strong> · ${muted('Sand, navy and olive')}`, { size: 16, align: 'center', padding: '2px 32px 4px' })
        + text('⚠ Only a small batch arrived. Last time it sold out in four days.', { size: 13, align: 'center', color: '[[brand.muted]]', padding: '4px 48px 0' })
        + button('Shop now', '[[brand.website]]', { align: 'center', padding: '18px 32px 28px' })))
      + section(column(divider('0 32px') + heading('You might also like', 18, { align: 'center', padding: '20px 32px 0' })))
      + section(productCard(0, 'Card holder', '<span data-ov-placeholder="required" data-ov-hint="Set your real price" data-ov-sample="£18.00">£18.00</span>') + productCard(2, 'Weekend bag', '<span data-ov-placeholder="required" data-ov-hint="Set your real price" data-ov-sample="£95.00">£95.00</span>') + productCard(1, 'Travel pouch', '<span data-ov-placeholder="required" data-ov-hint="Set your real price" data-ov-sample="£22.00">£22.00</span>'), { padding: '0 22px 8px' })
      + footer()),
  },
  {
    key: 'ecom-review-request', name: 'Review request after purchase', category: 'E-commerce', marketing: true,
    description: 'The purchased product, a five-star rating row that links to the review form, and a social share prompt.',
    subject: 'How are you getting on with your order?', preheader: 'Two minutes to help other shoppers choose.',
    mjml: email(header('Order #10234')
      + section(column(heading('How did we do, {{contact.first_name | there}}?', 26, { padding: '28px 32px 6px' })
        + text('Your order arrived a week ago. Honest reviews help other shoppers choose, and they help us make better products.')))
      + productLine(0, 'Everyday tote, sand', 'Delivered <span data-ov-placeholder="required" data-ov-hint="Delivery date from your shop" data-ov-sample="12 March">12 March</span> · Qty 1', '<span data-ov-placeholder="required" data-ov-hint="Set your real price" data-ov-sample="£48.00">£48.00</span>')
      + section(column(text('Tap a star to rate it', { size: 14, align: 'center', weight: 600, padding: '20px 32px 4px' })
        + `<mj-text align="center" padding="4px 32px 4px">${[1, 2, 3, 4, 5].map(score => `<a href="[[brand.website]]?rating=${score}" style="text-decoration:none"><img src="${star(score <= 4)}" width="28" height="28" alt="${score} star${score > 1 ? 's' : ''}" style="margin:0 3px;border:0"></a>`).join('')}</mj-text>`
        + text('It takes about two minutes. Photos are very welcome.', { size: 13, align: 'center', color: '[[brand.muted]]', padding: '4px 32px 0' })
        + button('Write a review', '[[brand.website]]', { align: 'center', padding: '16px 32px 24px' })), { background: '[[brand.background]]', padding: '0 0 4px' })
      + section(column(heading('Show us how you use it', 17, { align: 'center', padding: '24px 32px 2px' })
        + text('Share a photo and tag us. We feature a customer every week.', { size: 14, align: 'center', padding: '0 48px 4px' })
        + '[[brand.social]]' + spacer(8)))
      + footer()),
  },
  // ── Customer retention ──
  {
    key: 'retention-winback', name: 'Win-back offer', category: 'Customer retention', marketing: true,
    description: 'A warm "we miss you" hero, a personal coupon with an expiry date and what changed since the last visit.',
    subject: 'We miss you, {{contact.first_name | friend}} — here is 20% off', preheader: 'A thank-you offer for coming back, valid for 14 days.',
    mjml: email(header('', { center: true })
      + section(column(image(heroArt(2, 600, 220, 'We miss you'), 'Illustration with the words We miss you')))
      + section(column(heading('It has been a while, {{contact.first_name | friend}}', 26, { align: 'center', padding: '28px 32px 6px' })
        + text('We noticed you have not been back for a few months. We have been busy making things better, and we would love to show you.', { align: 'center', padding: '0 48px 16px' })))
      + section(column(text('YOUR WELCOME-BACK CODE', { size: 12, align: 'center', weight: 700, color: '[[brand.primary]]', padding: '22px 24px 4px' })
        + text('<span style="display:inline-block;border:2px dashed [[brand.primary]];padding:10px 24px;border-radius:6px;letter-spacing:4px;font-weight:700">COMEBACK20</span>', { size: 22, align: 'center', padding: '6px 24px 6px' })
        + text('<span data-ov-placeholder="required" data-ov-hint="Your real offer and expiry date" data-ov-sample="20% off your next order · valid until 31 March">20% off your next order · valid until 31 March</span>', { size: 13, align: 'center', color: '[[brand.muted]]', padding: '4px 24px 22px' }), { background: '[[brand.background]]', radius: '12px' }), { padding: '0 48px' })
      + section(column(heading('What is new since your last visit', 18, { padding: '28px 32px 4px' })))
      + [['1', 'Faster delivery', '<span data-ov-placeholder="required" data-ov-hint="A change you actually made" data-ov-sample="Next-day delivery is now free on orders over £50.">Next-day delivery is now free on orders over £50.</span>'], ['2', 'A refreshed range', '<span data-ov-placeholder="required" data-ov-hint="A change you actually made" data-ov-sample="New products, chosen with customer feedback.">New products, chosen with customer feedback.</span>'], ['3', 'Easier returns', '<span data-ov-placeholder="required" data-ov-hint="A change you actually made" data-ov-sample="Print-free returns at drop-off points near you.">Print-free returns at drop-off points near you.</span>']]
        .map(([n, title, body]) => section(column(image(badge(n), title, { width: 36, padding: '10px 0 0 32px', align: 'left' }), { width: '16%' })
          + column(text(`<strong>${title}</strong><br>${body}`, { size: 14, padding: '8px 32px 8px 4px' }), { width: '84%' }))).join('')
      + section(column(button('Use my 20% off', '[[brand.website]]', { align: 'center', padding: '20px 32px 12px' })
        + text('Not interested any more? You can unsubscribe below and we will not email you again.', { size: 12, align: 'center', color: '[[brand.muted]]', padding: '0 48px 20px' })))
      + footer()),
  },
  {
    key: 'retention-renewal', name: 'Renewal reminder', category: 'Customer retention', marketing: true,
    description: 'Renewal details table, your year in numbers and two clear paths: keep the plan or change it.',
    subject: 'Your plan renews on 1 April', preheader: 'Nothing to do if you are happy, and it is easy to make changes.',
    mjml: email(header('Your account')
      + section(column(heading('Your plan renews in 30 days', 26, { padding: '28px 32px 6px' })
        + text('Hi {{contact.first_name | there}}, here is a summary of the renewal for {{contact.company | your account}} so there are no surprises.')))
      + section(column(rows([['Plan', '{{contact.company | Your plan}}'], ['Seats', '<span data-ov-placeholder="required" data-ov-hint="Seat count from billing" data-ov-sample="12">12</span>'], ['Renewal date', '<span data-ov-placeholder="required" data-ov-hint="Renewal date from billing" data-ov-sample="1 April">1 April</span>'], ['Payment method', '<span data-ov-placeholder="required" data-ov-hint="Payment method from billing" data-ov-sample="Card ending 4242">Card ending 4242</span>']]) + rows([['Amount', '<span data-ov-placeholder="required" data-ov-hint="Renewal amount from billing" data-ov-sample="£2,880.00 + VAT">£2,880.00 + VAT</span>']], { bold: true })))
      + section(column(heading('Your year in numbers', 17, { padding: '24px 32px 0' })))
      + section([['<span data-ov-placeholder="required" data-ov-hint="A figure from their account" data-ov-sample="14,200">14,200</span>', 'emails sent'], ['<span data-ov-placeholder="required" data-ov-hint="A figure from their account" data-ov-sample="38%">38%</span>', 'average open rate'], ['<span data-ov-placeholder="required" data-ov-hint="A figure from their account" data-ov-sample="312">312</span>', 'new customers']].map(([value, label]) => column(heading(value, 26, { align: 'center', color: '[[brand.primary]]', padding: '12px 8px 0' })
        + text(label, { size: 13, align: 'center', color: '[[brand.muted]]', padding: '0 8px 12px' }))).join(''), { padding: '0 16px' })
      + section(column(heading('Happy as you are?', 16, { padding: '18px 24px 0' }) + text('You do not need to do anything. Your plan renews automatically and we email the invoice.', { size: 14, padding: '4px 24px 20px' }), { width: '50%', background: '[[brand.background]]' })
        + column(heading('Want a change?', 16, { padding: '18px 24px 0' }) + text('Add seats, switch to monthly or talk to us about your needs.', { size: 14, padding: '4px 24px 0' })
          + button('Review my plan', '[[brand.website]]', { padding: '10px 24px 20px' }), { width: '50%' }), { padding: '16px 0' })
      + footer()),
  },
  {
    key: 'retention-nps', name: 'NPS feedback survey', category: 'Customer retention', marketing: true,
    description: 'A one-question 0–10 recommendation scale where each score is a link, with a follow-up survey button.',
    subject: 'One quick question, {{contact.first_name | there}}', preheader: 'How likely are you to recommend us? One click is enough.',
    mjml: email(header('Feedback')
      + section(column(heading('How likely are you to recommend [[brand.name]] to a friend or colleague?', 22, { align: 'center', padding: '32px 40px 8px' })
        + text('Click a number. That is it — one click records your answer.', { size: 14, align: 'center', color: '[[brand.muted]]', padding: '0 40px 12px' })
        + scoreScale() + spacer(12)))
      + section(column(divider('8px 32px') + heading('Got two more minutes?', 17, { padding: '12px 32px 2px' })
        + text('Tell us what is working and what is not in a five-question survey. We read every answer, and the product team reviews them each month.', { size: 14 })
        + button('Take the short survey', '[[brand.website]]', { padding: '12px 32px 8px' })
        + text('Thank you, {{contact.first_name | there}}. Your feedback shapes what we build next.', { size: 14, padding: '8px 32px 24px' })))
      + footer()),
  },
  // ── Sales ──
  {
    key: 'sales-proposal-followup', name: 'Proposal follow-up', category: 'Sales', marketing: true,
    description: 'A personal note after sending a proposal, with a summary card and the next three steps.',
    subject: 'Following up on the proposal for {{contact.company | your team}}', preheader: 'A quick summary and what happens next.',
    mjml: email(section(column(spacer(24) + '[[brand.logo_block]]' + spacer(8)
      + text('Hi {{contact.first_name | there}},', { size: 16, padding: '12px 32px 4px' })
      + text('Thanks again for your time last week. I wanted to make sure the proposal for {{contact.company | your team}} reached you, and to answer any questions before you share it internally.', { size: 16 })))
      + section(column(heading('Proposal summary', 16, { padding: '18px 24px 2px' })
        + rows([['Scope', 'Platform, onboarding and training'], ['Term', '12 months'], ['Investment', '<span data-ov-placeholder="required" data-ov-hint="Your quoted price" data-ov-sample="£18,400">£18,400</span>'], ['Valid until', '<span data-ov-placeholder="required" data-ov-hint="Quote expiry date" data-ov-sample="30 April">30 April</span>']])
        + text(link('Open the proposal →'), { size: 14, padding: '8px 32px 18px' }), { background: '[[brand.background]]', radius: '10px' }), { padding: '8px 32px' })
      + section(column(heading('Suggested next steps', 16, { padding: '16px 32px 2px' })
        + text('1. Review the proposal with your team<br>2. A 30-minute call to answer questions<br>3. Agree a start date — onboarding begins within a week', { size: 15, lineHeight: '1.9' })
        + button('Book the follow-up call')
        + text('If the timing is not right, just let me know and I will check back later.', { size: 15, padding: '0 32px 4px' })
        + signature('Jordan Lee', 'Account Executive')))
      + footer()),
  },
  {
    key: 'sales-meeting-recap', name: 'Meeting recap with next steps', category: 'Sales', marketing: true,
    description: 'Discussion notes, decisions and an action table with owners and due dates.',
    subject: 'Recap: our call and next steps', preheader: 'What we agreed, who does what and by when.',
    mjml: email(header('Meeting notes')
      + section(column(heading('Recap of our call', 26, { padding: '28px 32px 4px' })
        + text(muted('<span data-ov-placeholder="required" data-ov-hint="Meeting date and length" data-ov-sample="Tuesday 10 March · 45 minutes">Tuesday 10 March · 45 minutes</span> · {{contact.full_name | You}}, <span data-ov-placeholder="required" data-ov-hint="Who attended from your team" data-ov-sample="Jordan Lee and Priya Nair">Jordan Lee and Priya Nair</span>'), { size: 13, padding: '0 32px 8px' })
        + text('Hi {{contact.first_name | there}}, thanks for a really useful conversation. Here is what we covered so everyone is on the same page.')))
      + section(column(heading('What we discussed', 16, { padding: '16px 32px 2px' })
        + text('• Your current process and where time is lost<br>• Integration with your CRM and billing tools<br>• Rollout for the sales and support teams', { size: 14, lineHeight: '1.9' }), { width: '50%' })
        + column(heading('What we decided', 16, { padding: '16px 32px 2px' })
          + text('• Start with a four-week pilot<br>• Sales team first, support in phase two<br>• Weekly check-ins during the pilot', { size: 14, lineHeight: '1.9' }), { width: '50%' }))
      + section(column(heading('Next steps', 16, { padding: '20px 32px 2px' })
        + actionTable([['Send the pilot plan and timeline', '<span data-ov-placeholder="required" data-ov-hint="Owner" data-ov-sample="Jordan">Jordan</span>', '<span data-ov-placeholder="required" data-ov-hint="Due date" data-ov-sample="13 Mar">13 Mar</span>'], ['Share CRM admin access for setup', '{{contact.first_name | You}}', '<span data-ov-placeholder="required" data-ov-hint="Due date" data-ov-sample="17 Mar">17 Mar</span>'], ['Pilot kickoff with the sales team', 'Both', '<span data-ov-placeholder="required" data-ov-hint="Due date" data-ov-sample="24 Mar">24 Mar</span>']])))
      + section(column(button('Confirm the kickoff date') + text('Anything I missed or got wrong? Reply and I will update the notes.', { size: 14, padding: '0 32px 4px' })
        + signature('Jordan Lee', 'Account Executive')))
      + footer()),
  },
  {
    key: 'sales-personal-outreach', name: 'Personal outreach (plain style)', category: 'Sales', marketing: true,
    description: 'A plain, letter-style first message with no images or buttons: short paragraphs, one link and a P.S.',
    subject: 'Quick question about {{contact.company | your team}}', preheader: 'A short note, not a newsletter.',
    mjml: email(section(column(spacer(28)
      + text('Hi {{contact.first_name | there}},', { size: 15, padding: '0 36px 6px' })
      + text('I work with operations leads at companies like {{contact.company | yours}} who are trying to spend less time on manual reporting.', { size: 15, padding: '6px 36px' })
      + text('Most of them tell me the same thing: the data exists, but pulling it together every week takes a day nobody has. We helped one team get that down to twenty minutes.', { size: 15, padding: '6px 36px' })
      + text(`Would it be worth a short conversation to see if the same is possible for you? If so, ${link('pick any time that suits you', '[[brand.website]]')}.`, { size: 15, padding: '6px 36px' })
      + text('Thanks,<br>Sam', { size: 15, padding: '12px 36px 6px' })
      + text(muted('Sam Rivera · Partnerships · [[brand.name]]'), { size: 13, padding: '0 36px 6px' })
      + text('P.S. If this is not your area, I would be grateful if you could point me to the right person.', { size: 14, padding: '12px 36px 28px' }), { padding: '0' }), { background: '#ffffff' })
      + footer({ background: '#ffffff' }), { background: '#ffffff' }),
  },
];

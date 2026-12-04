// OVELIO 3.0 template industries (workstream E). Shared by the email and landing-page catalogues: one content pack per
// industry with generic, editable copy. Packs never contain customer names, results, statistics, prices or dates:
// anything a reader could take as a factual claim is rendered as a required placeholder by the layouts.

export type Item = { title: string; body: string };

export type IndustryPack = {
  key: string;
  label: string;
  /** What the business is, e.g. "practice", "studio". */
  offering: string;
  audience: string;
  /** Short brand-like name shown in page navigation until the customer edits it. */
  sampleBrand: string;
  services: Item[];
  products: Item[];
  articles: Item[];
  tips: string[];
  steps: Item[];
  faq: { q: string; a: string }[];
  event: { name: string; format: string; topic: string };
  launch: { name: string; promise: string };
  magnet: { name: string; promise: string };
  meeting: string;
  booking: string;
  role: { title: string; body: string };
  palette: { accent: string; soft: string; ink: string; alt: string; heroBg: string; heroInk: string; heroMuted: string; serif: boolean; radius: number };
};

export const industryPacks: IndustryPack[] = [
  {
    key: 'professional-services', label: 'Professional services', offering: 'practice', audience: 'clients', sampleBrand: 'Your Practice',
    services: [
      { title: 'Advisory', body: 'Plain-language advice on the decisions that shape your year.' },
      { title: 'Compliance', body: 'Deadlines, filings and reviews handled before they become urgent.' },
      { title: 'Planning', body: 'A written plan with options, trade-offs and clear next steps.' },
      { title: 'Training', body: 'Short sessions that help your team apply the advice themselves.' },
    ],
    products: [
      { title: 'Annual review', body: 'A structured look at the year ahead.' },
      { title: 'Advisory retainer', body: 'Ongoing access to a named adviser.' },
      { title: 'Project support', body: 'Help with one specific change.' },
      { title: 'Team workshop', body: 'Half-day training for your staff.' },
    ],
    articles: [
      { title: 'Year-end checklist', body: 'The deadlines and decisions to plan for this quarter.' },
      { title: 'Regulation update', body: 'What recent changes mean for businesses like yours.' },
      { title: 'Question of the month', body: 'A common client question, answered in plain English.' },
      { title: 'Planning for growth', body: 'How to prepare your records before you expand.' },
      { title: 'Five documents to keep', body: 'What to file, where to keep it and for how long.' },
    ],
    tips: ['Book your review before the busiest month', 'Keep receipts in one shared folder', 'Ask before you sign anything long-term'],
    steps: [
      { title: 'Tell us where you are', body: 'A short call about your situation and goals.' },
      { title: 'Receive your plan', body: 'Written options with costs agreed up front.' },
      { title: 'Review together', body: 'Regular check-ins as things change.' },
    ],
    faq: [
      { q: 'How do your fees work?', a: 'We agree the scope and fee in writing before any work starts.' },
      { q: 'Can we meet online?', a: 'Yes. Most meetings work well by video, and we can meet in person when it helps.' },
      { q: 'What should I prepare?', a: 'Nothing for the first call. We will tell you exactly what we need afterwards.' },
    ],
    event: { name: 'Business briefing', format: 'Breakfast briefing', topic: 'the changes that matter this year' },
    launch: { name: 'Client portal', promise: 'Documents, deadlines and messages in one secure place.' },
    magnet: { name: 'The year-end planning guide', promise: 'A practical checklist for the quarter ahead.' },
    meeting: 'consultation', booking: 'Book a consultation',
    role: { title: 'Client manager', body: 'Look after a portfolio of clients and their advisers.' },
    palette: { accent: '#1f5c4a', soft: '#e3efe9', ink: '#132620', alt: '#f4f7f5', heroBg: 'linear-gradient(180deg, #eef5f1 0%, #ffffff 100%)', heroInk: '#132620', heroMuted: '#4b5f57', serif: true, radius: 8 },
  },
  {
    key: 'construction', label: 'Construction & trades', offering: 'firm', audience: 'customers', sampleBrand: 'Your Build Co.',
    services: [
      { title: 'Extensions', body: 'Design, approvals and build managed by one team.' },
      { title: 'Renovations', body: 'Kitchens, bathrooms and full refurbishments.' },
      { title: 'Repairs', body: 'Roofing, damp and structural repairs done properly.' },
      { title: 'Maintenance', body: 'Planned upkeep for homes and commercial sites.' },
    ],
    products: [
      { title: 'Site survey', body: 'A visit to measure, assess and advise.' },
      { title: 'Fixed quote', body: 'An itemised price before work starts.' },
      { title: 'Project management', body: 'One point of contact from start to finish.' },
      { title: 'Maintenance plan', body: 'Scheduled checks to prevent bigger repairs.' },
    ],
    articles: [
      { title: 'Planning a renovation', body: 'What to decide before the first quote.' },
      { title: 'Seasonal maintenance', body: 'Checks that save on repairs later in the year.' },
      { title: 'Reading a quote', body: 'What a good quote includes and what to ask about.' },
      { title: 'Materials we use', body: 'Why we choose the materials we do.' },
      { title: 'On site this month', body: 'A look at the projects our team is working on.' },
    ],
    tips: ['Check gutters before the wet season', 'Ask for an itemised quote', 'Agree a schedule in writing'],
    steps: [
      { title: 'Request a survey', body: 'Tell us about the job and pick a time to visit.' },
      { title: 'Get a fixed quote', body: 'An itemised price and schedule in writing.' },
      { title: 'We build, you relax', body: 'Regular updates until the final walkthrough.' },
    ],
    faq: [
      { q: 'Do you handle approvals?', a: 'We can prepare and submit applications where the project needs them.' },
      { q: 'Is the quote fixed?', a: 'Yes, for the agreed scope. Any change is priced and approved before we do it.' },
      { q: 'Who will I deal with?', a: 'A named project manager is your contact from survey to sign-off.' },
    ],
    event: { name: 'Open site day', format: 'On site', topic: 'how a project runs from survey to handover' },
    launch: { name: 'Planned maintenance', promise: 'Scheduled checks that keep small jobs small.' },
    magnet: { name: 'The renovation planner', promise: 'Budget, timeline and questions to ask before you start.' },
    meeting: 'site survey', booking: 'Book a survey',
    role: { title: 'Site supervisor', body: 'Run day-to-day work on residential projects.' },
    palette: { accent: '#c2410c', soft: '#fdebdd', ink: '#1c1917', alt: '#f7f4f1', heroBg: 'linear-gradient(135deg, #1c1917 0%, #3f3a36 100%)', heroInk: '#ffffff', heroMuted: '#e7e5e4', serif: false, radius: 6 },
  },
  {
    key: 'property', label: 'Property', offering: 'agency', audience: 'buyers and landlords', sampleBrand: 'Your Property Co.',
    services: [
      { title: 'Sales', body: 'Valuation, marketing and viewings handled for you.' },
      { title: 'Lettings', body: 'Tenant finding, referencing and move-in.' },
      { title: 'Management', body: 'Rent, repairs and inspections managed.' },
      { title: 'Valuations', body: 'An evidence-based view of what your home could achieve.' },
    ],
    products: [
      { title: 'Market appraisal', body: 'A visit and a written valuation.' },
      { title: 'Tenant find', body: 'Marketing, viewings and referencing.' },
      { title: 'Full management', body: 'We look after the property day to day.' },
      { title: 'Viewing day', body: 'Open viewings for selected homes.' },
    ],
    articles: [
      { title: 'Preparing for viewings', body: 'Simple changes that help buyers picture themselves there.' },
      { title: 'Landlord checklist', body: 'Certificates and checks to keep up to date.' },
      { title: 'Understanding offers', body: 'What to weigh beyond the headline number.' },
      { title: 'Moving day plan', body: 'A timeline from offer accepted to keys.' },
      { title: 'Local area guide', body: 'Schools, transport and amenities near you.' },
    ],
    tips: ['Book a valuation before you list', 'Keep safety certificates in date', 'Declutter before photographs'],
    steps: [
      { title: 'Book a valuation', body: 'We visit and talk through the market with you.' },
      { title: 'Go to market', body: 'Photography, listing and viewings arranged.' },
      { title: 'Agree and complete', body: 'We negotiate and keep the sale moving.' },
    ],
    faq: [
      { q: 'How is the valuation worked out?', a: 'We compare recent sales and current listings near you and explain the evidence.' },
      { q: 'Do you accompany viewings?', a: 'Yes, unless you prefer to show buyers around yourself.' },
      { q: 'What does management include?', a: 'Rent collection, repairs, inspections and compliance reminders.' },
    ],
    event: { name: 'Open viewing day', format: 'Open house', topic: 'homes now available in the area' },
    launch: { name: 'Online landlord account', promise: 'Statements, repairs and documents in one place.' },
    magnet: { name: 'The seller’s guide', promise: 'Everything to prepare before your home goes on the market.' },
    meeting: 'valuation', booking: 'Book a valuation',
    role: { title: 'Lettings negotiator', body: 'Match tenants with homes and run viewings.' },
    palette: { accent: '#1e3a5f', soft: '#e2eaf3', ink: '#0f1d2e', alt: '#f3f6f9', heroBg: 'linear-gradient(180deg, #e9eff6 0%, #ffffff 100%)', heroInk: '#0f1d2e', heroMuted: '#475569', serif: true, radius: 4 },
  },
  {
    key: 'retail', label: 'Retail & e-commerce', offering: 'shop', audience: 'shoppers', sampleBrand: 'Your Shop',
    services: [
      { title: 'Free returns', body: 'Change your mind within the returns window.' },
      { title: 'Click and collect', body: 'Order online, collect in store.' },
      { title: 'Gift wrapping', body: 'Wrapped and ready with a handwritten note.' },
      { title: 'Rewards', body: 'Earn points on every order.' },
    ],
    products: [
      { title: 'Everyday tote', body: 'Recycled canvas, made to last.' },
      { title: 'Ceramic mug set', body: 'Hand-glazed, set of two.' },
      { title: 'Linen throw', body: 'Soft, breathable, four colours.' },
      { title: 'Desk planner', body: 'Undated, twelve months.' },
    ],
    articles: [
      { title: 'How to style a small space', body: 'Ideas from our buying team.' },
      { title: 'Care guide', body: 'Keep your favourites looking new for longer.' },
      { title: 'Behind the makers', body: 'Meet the workshops behind the collection.' },
      { title: 'Gift guide', body: 'Thoughtful picks for every budget.' },
      { title: 'New this season', body: 'What has just arrived in store and online.' },
    ],
    tips: ['Check sizes before you order', 'Save favourites to your wishlist', 'Join rewards to earn on every order'],
    steps: [
      { title: 'Create your account', body: 'Save addresses and track orders.' },
      { title: 'Build a wishlist', body: 'Keep the things you love in one place.' },
      { title: 'Earn rewards', body: 'Points on every order, spend them on anything.' },
    ],
    faq: [
      { q: 'How long does delivery take?', a: 'Delivery times are shown at checkout for your address.' },
      { q: 'Can I return an item?', a: 'Yes, within the returns window shown on our returns page.' },
      { q: 'Do you ship abroad?', a: 'Available destinations are listed at checkout.' },
    ],
    event: { name: 'Late-night shopping evening', format: 'In store', topic: 'the new collection' },
    launch: { name: 'The new collection', promise: 'New colours and pieces, available now.' },
    magnet: { name: 'The seasonal style guide', promise: 'Outfits and room ideas built from the new range.' },
    meeting: 'personal shopping appointment', booking: 'Book a styling session',
    role: { title: 'Store assistant', body: 'Help customers find what they came in for.' },
    palette: { accent: '#9a3412', soft: '#f6e7db', ink: '#2a1a12', alt: '#faf5ef', heroBg: 'linear-gradient(180deg, #f6ece2 0%, #fffaf5 100%)', heroInk: '#2a1a12', heroMuted: '#6b5446', serif: true, radius: 2 },
  },
  {
    key: 'hospitality', label: 'Hospitality', offering: 'restaurant', audience: 'guests', sampleBrand: 'Your Restaurant',
    services: [
      { title: 'Seasonal menu', body: 'Dishes that change with what is good this month.' },
      { title: 'Private dining', body: 'A room of your own for celebrations and dinners.' },
      { title: 'Events', body: 'Tastings, supper clubs and special evenings.' },
      { title: 'Gift vouchers', body: 'A meal to give, delivered by email.' },
    ],
    products: [
      { title: 'Set lunch', body: 'Two or three courses, served quickly.' },
      { title: 'Tasting menu', body: 'A series of small courses from the kitchen.' },
      { title: 'Private room', body: 'For groups who want their own space.' },
      { title: 'Gift voucher', body: 'Any amount, valid for any menu.' },
    ],
    articles: [
      { title: 'What is in season', body: 'The produce shaping this month’s menu.' },
      { title: 'Meet the kitchen', body: 'The people behind your dinner.' },
      { title: 'Wine notes', body: 'Bottles our team is enjoying right now.' },
      { title: 'Recipe to try at home', body: 'A simple dish from our menu.' },
      { title: 'Upcoming evenings', body: 'Tastings and supper clubs to book.' },
    ],
    tips: ['Book early for weekends', 'Tell us about allergies when you book', 'Ask about the private room for groups'],
    steps: [
      { title: 'Choose a date', body: 'Pick the evening and party size.' },
      { title: 'Tell us your preferences', body: 'Dietary needs and occasions.' },
      { title: 'We confirm', body: 'Confirmation and directions by email.' },
    ],
    faq: [
      { q: 'Do you cater for dietary needs?', a: 'Yes. Tell us when you book and the kitchen will plan for it.' },
      { q: 'Is there a deposit for groups?', a: 'Group bookings may need a deposit; the booking page explains the terms.' },
      { q: 'Can I bring a cake?', a: 'Yes, let us know in advance and we will look after it.' },
    ],
    event: { name: 'Supper club', format: 'Dinner event', topic: 'a seasonal menu cooked for one night' },
    launch: { name: 'The new seasonal menu', promise: 'New dishes built around this season’s produce.' },
    magnet: { name: 'The kitchen’s recipe card set', promise: 'Five dishes from our menu to cook at home.' },
    meeting: 'table', booking: 'Book a table',
    role: { title: 'Front of house', body: 'Welcome guests and look after their evening.' },
    palette: { accent: '#7f1d1d', soft: '#f6e3e1', ink: '#231313', alt: '#fbf7f4', heroBg: 'linear-gradient(180deg, #2b1717 0%, #432222 100%)', heroInk: '#ffffff', heroMuted: '#f1d9d6', serif: true, radius: 10 },
  },
  {
    key: 'beauty-fitness', label: 'Beauty & fitness', offering: 'studio', audience: 'members', sampleBrand: 'Your Studio',
    services: [
      { title: 'Classes', body: 'Small-group sessions for every level.' },
      { title: 'Personal training', body: 'A plan built around your goals.' },
      { title: 'Treatments', body: 'Time to restore and recover.' },
      { title: 'Memberships', body: 'Flexible plans that fit your week.' },
    ],
    products: [
      { title: 'Intro pack', body: 'A first set of sessions to try us out.' },
      { title: 'Monthly membership', body: 'Unlimited classes on your schedule.' },
      { title: 'Treatment package', body: 'A course of treatments booked together.' },
      { title: 'Gift card', body: 'Give someone a session they will remember.' },
    ],
    articles: [
      { title: 'Building a routine that lasts', body: 'Small habits that make the biggest difference.' },
      { title: 'Recovery basics', body: 'Why rest days matter as much as training days.' },
      { title: 'Meet the instructors', body: 'The people running your sessions.' },
      { title: 'New on the timetable', body: 'Classes added this month.' },
      { title: 'Skincare by season', body: 'How to adjust your routine as the weather changes.' },
    ],
    tips: ['Arrive ten minutes early for your first class', 'Book recurring sessions to keep the habit', 'Tell your instructor about injuries'],
    steps: [
      { title: 'Book your first session', body: 'Pick a class or treatment that suits you.' },
      { title: 'Meet your instructor', body: 'A short chat about goals and any injuries.' },
      { title: 'Find your rhythm', body: 'Set recurring bookings that fit your week.' },
    ],
    faq: [
      { q: 'I am a beginner. Is that okay?', a: 'Yes. Instructors offer options for every level in each session.' },
      { q: 'Can I pause my membership?', a: 'Membership terms, including pauses, are listed on our pricing page.' },
      { q: 'What should I bring?', a: 'Comfortable clothes and water. We provide mats and equipment.' },
    ],
    event: { name: 'Open studio day', format: 'Taster sessions', topic: 'classes and treatments you can try' },
    launch: { name: 'The new timetable', promise: 'More classes at the times you asked for.' },
    magnet: { name: 'The four-week starter plan', promise: 'A simple routine to build a lasting habit.' },
    meeting: 'session', booking: 'Book a session',
    role: { title: 'Class instructor', body: 'Lead small-group sessions for every level.' },
    palette: { accent: '#9d174d', soft: '#fbe4ee', ink: '#24131b', alt: '#fbf5f8', heroBg: 'linear-gradient(180deg, #fbeef3 0%, #ffffff 100%)', heroInk: '#24131b', heroMuted: '#6b4a59', serif: false, radius: 18 },
  },
  {
    key: 'education', label: 'Education & training', offering: 'academy', audience: 'learners', sampleBrand: 'Your Academy',
    services: [
      { title: 'Short courses', body: 'Focused learning you can finish in weeks.' },
      { title: 'Workshops', body: 'Hands-on sessions with practical exercises.' },
      { title: 'Team training', body: 'Programmes tailored for organisations.' },
      { title: 'Mentoring', body: 'One-to-one support from an experienced tutor.' },
    ],
    products: [
      { title: 'Foundation course', body: 'Start with the essentials.' },
      { title: 'Advanced course', body: 'Go further with real projects.' },
      { title: 'Team licence', body: 'Seats for your whole team.' },
      { title: 'Mentoring sessions', body: 'Book time with a tutor.' },
    ],
    articles: [
      { title: 'How to study effectively', body: 'Techniques that help learning stick.' },
      { title: 'Course spotlight', body: 'What you will learn and who it is for.' },
      { title: 'From the tutors', body: 'Advice from the people who teach our courses.' },
      { title: 'Learning at work', body: 'Making time for training in a busy week.' },
      { title: 'Upcoming start dates', body: 'Courses opening for enrolment soon.' },
    ],
    tips: ['Block time in your calendar to study', 'Practise with a real project', 'Ask questions in the live sessions'],
    steps: [
      { title: 'Choose a course', body: 'Pick the level that suits you.' },
      { title: 'Enrol and start', body: 'Access materials as soon as you join.' },
      { title: 'Complete and apply', body: 'Finish your project and put it to work.' },
    ],
    faq: [
      { q: 'Are courses online?', a: 'Each course page shows whether it runs online, in person or both.' },
      { q: 'Do I get a certificate?', a: 'Courses that issue a certificate say so on their page.' },
      { q: 'Can my employer pay?', a: 'Yes. We can invoice your organisation directly.' },
    ],
    event: { name: 'Open evening', format: 'Information session', topic: 'courses starting next term' },
    launch: { name: 'New course programme', promise: 'Courses designed with practitioners in the field.' },
    magnet: { name: 'The course chooser guide', promise: 'Find the right course for where you are now.' },
    meeting: 'advice call', booking: 'Book an advice call',
    role: { title: 'Course tutor', body: 'Teach practical courses to adult learners.' },
    palette: { accent: '#3730a3', soft: '#e7e8fb', ink: '#151638', alt: '#f5f5fd', heroBg: 'linear-gradient(160deg, #eef0ff 0%, #ffffff 70%)', heroInk: '#151638', heroMuted: '#4b4e75', serif: false, radius: 12 },
  },
  {
    key: 'recruitment', label: 'Recruitment', offering: 'agency', audience: 'candidates and employers', sampleBrand: 'Your Recruitment Co.',
    services: [
      { title: 'Permanent hiring', body: 'Shortlists of candidates who match the role.' },
      { title: 'Contract staffing', body: 'Skilled people for fixed-term projects.' },
      { title: 'Executive search', body: 'Discreet searches for senior roles.' },
      { title: 'Career advice', body: 'CV reviews and interview preparation.' },
    ],
    products: [
      { title: 'Role briefing', body: 'A call to define the role and the candidate.' },
      { title: 'Shortlist', body: 'Screened candidates ready to interview.' },
      { title: 'CV review', body: 'Feedback to sharpen your application.' },
      { title: 'Interview coaching', body: 'Practice and preparation for the big day.' },
    ],
    articles: [
      { title: 'Writing a job advert that works', body: 'What candidates look for first.' },
      { title: 'Interview preparation', body: 'Questions to expect and how to answer them.' },
      { title: 'Hiring market update', body: 'What we are seeing in roles we recruit for.' },
      { title: 'Onboarding new starters', body: 'The first week that keeps people.' },
      { title: 'New roles this week', body: 'Positions we are recruiting for now.' },
    ],
    tips: ['Keep your CV to two pages', 'Prepare examples for each requirement', 'Follow up after every interview'],
    steps: [
      { title: 'Tell us what you need', body: 'A short briefing about the role or your next move.' },
      { title: 'Meet the shortlist', body: 'Screened candidates or matched roles.' },
      { title: 'Make the offer', body: 'We support you through offer and start date.' },
    ],
    faq: [
      { q: 'How do your fees work?', a: 'Our terms of business set out fees before we start a search.' },
      { q: 'Is my application confidential?', a: 'Yes. We never share your details without your permission.' },
      { q: 'Which sectors do you cover?', a: 'The roles we recruit for are listed on our sectors page.' },
    ],
    event: { name: 'Careers evening', format: 'Networking evening', topic: 'roles and employers hiring now' },
    launch: { name: 'Candidate portal', promise: 'Track applications and interviews in one place.' },
    magnet: { name: 'The hiring manager’s toolkit', promise: 'Templates for adverts, interviews and offers.' },
    meeting: 'briefing call', booking: 'Book a briefing call',
    role: { title: 'Recruitment consultant', body: 'Match great people with great employers.' },
    palette: { accent: '#0e7490', soft: '#dff3f7', ink: '#0c2430', alt: '#f2f8fa', heroBg: 'linear-gradient(135deg, #0c2430 0%, #164e63 100%)', heroInk: '#ffffff', heroMuted: '#cfe8ef', serif: false, radius: 10 },
  },
  {
    key: 'media-creative', label: 'Media & creative', offering: 'studio', audience: 'clients', sampleBrand: 'Your Creative Studio',
    services: [
      { title: 'Brand identity', body: 'Positioning, naming and visual identity.' },
      { title: 'Content production', body: 'Photography, video and writing.' },
      { title: 'Campaigns', body: 'Ideas made real across channels.' },
      { title: 'Digital design', body: 'Websites and products people enjoy using.' },
    ],
    products: [
      { title: 'Brand sprint', body: 'A focused workshop to set direction.' },
      { title: 'Content package', body: 'A month of planned content.' },
      { title: 'Campaign launch', body: 'Concept to delivery for one campaign.' },
      { title: 'Website refresh', body: 'A faster, clearer site.' },
    ],
    articles: [
      { title: 'What we learned this quarter', body: 'Lessons from recent studio work.' },
      { title: 'The brief we use', body: 'Better work starts with better questions.' },
      { title: 'Studio notes', body: 'What the team is reading and making.' },
      { title: 'Planning content', body: 'A simple calendar for a busy team.' },
      { title: 'Recent work', body: 'Projects we have recently delivered.' },
    ],
    tips: ['Write the brief before the moodboard', 'Agree one decision-maker', 'Plan content a month ahead'],
    steps: [
      { title: 'Share your brief', body: 'Tell us the goal, audience and timing.' },
      { title: 'See the direction', body: 'We present ideas and agree a route.' },
      { title: 'We make it', body: 'Production, review and delivery.' },
    ],
    faq: [
      { q: 'How do projects start?', a: 'With a short brief and a call to agree scope and timing.' },
      { q: 'Who owns the work?', a: 'Ownership and licensing are set out in each proposal.' },
      { q: 'Do you work with small teams?', a: 'Yes. We scope work to fit the budget and the goal.' },
    ],
    event: { name: 'Studio open evening', format: 'In person', topic: 'how we approach a creative brief' },
    launch: { name: 'Brand sprints', promise: 'A clear, tested brand direction in a focused sprint.' },
    magnet: { name: 'The creative brief template', promise: 'The questions that lead to better work.' },
    meeting: 'discovery call', booking: 'Book a discovery call',
    role: { title: 'Designer', body: 'Shape identities, campaigns and digital products.' },
    palette: { accent: '#111111', soft: '#eeeeea', ink: '#111111', alt: '#f4f3ef', heroBg: 'linear-gradient(180deg, #f4f3ef 0%, #ffffff 100%)', heroInk: '#111111', heroMuted: '#555550', serif: true, radius: 0 },
  },
  {
    key: 'manufacturing', label: 'Manufacturing & logistics', offering: 'company', audience: 'customers', sampleBrand: 'Your Manufacturing Co.',
    services: [
      { title: 'Contract manufacturing', body: 'Production runs built to your specification.' },
      { title: 'Warehousing', body: 'Secure storage with stock visibility.' },
      { title: 'Distribution', body: 'Scheduled deliveries to your customers.' },
      { title: 'Engineering support', body: 'Design for manufacture and prototyping.' },
    ],
    products: [
      { title: 'Prototype run', body: 'A small batch to prove the design.' },
      { title: 'Production contract', body: 'Scheduled runs at agreed volumes.' },
      { title: 'Storage plan', body: 'Pallet space with stock reporting.' },
      { title: 'Delivery schedule', body: 'Regular routes for your orders.' },
    ],
    articles: [
      { title: 'Planning for peak season', body: 'How to schedule production ahead of demand.' },
      { title: 'Specifying a part', body: 'The details that prevent costly revisions.' },
      { title: 'Inside the plant', body: 'A look at how a run is set up.' },
      { title: 'Packaging choices', body: 'Protecting goods while reducing waste.' },
      { title: 'Operations update', body: 'Changes to schedules and services.' },
    ],
    tips: ['Share forecasts early', 'Agree tolerances in writing', 'Review stock levels monthly'],
    steps: [
      { title: 'Send your specification', body: 'Drawings, volumes and timing.' },
      { title: 'Review the quote', body: 'Costs, lead times and quality checks.' },
      { title: 'Start production', body: 'Scheduled runs with regular updates.' },
    ],
    faq: [
      { q: 'What volumes do you handle?', a: 'Tell us your volumes and we will confirm what we can schedule.' },
      { q: 'Which certifications do you hold?', a: 'Current certificates are listed on our quality page.' },
      { q: 'Can you hold stock for us?', a: 'Yes, with stock reporting you can check at any time.' },
    ],
    event: { name: 'Plant tour', format: 'Site visit', topic: 'how production and quality checks run' },
    launch: { name: 'Online order tracking', promise: 'Production and delivery status in one view.' },
    magnet: { name: 'The specification checklist', promise: 'What to include so quotes are accurate first time.' },
    meeting: 'technical call', booking: 'Book a technical call',
    role: { title: 'Production operative', body: 'Run and check equipment on the production line.' },
    palette: { accent: '#1d4ed8', soft: '#e0e9fb', ink: '#0b1730', alt: '#f2f5fa', heroBg: 'linear-gradient(135deg, #0b1730 0%, #1e3a8a 100%)', heroInk: '#ffffff', heroMuted: '#c7d6f5', serif: false, radius: 4 },
  },
];

export const industryLabels: Record<string, string> = Object.fromEntries(industryPacks.map(pack => [pack.key, pack.label]));

/** Levenshtein distance between two section signatures (arrays of archetype:variant ids). */
export function signatureDistance(a: string[], b: string[]): number {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = previous[j];
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return previous[b.length];
}

/** Deterministic search over a recipe's slot options: returns the first combination (starting at `seed`) that `accept` allows. */
export function pickCombination<T>(slots: T[][], seed: number, accept: (choice: T[]) => boolean): T[] | null {
  const total = slots.reduce((product, slot) => product * slot.length, 1);
  const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;
  const stride = gcd(7919, total) === 1 ? 7919 : 1; // coprime with the total, so the walk visits every combination once
  for (let step = 0; step < total; step++) {
    let index = (seed + step * stride) % total;
    const choice: T[] = [];
    for (const slot of slots) {
      choice.push(slot[index % slot.length]);
      index = Math.floor(index / slot.length);
    }
    if (accept(choice)) return choice;
  }
  return null;
}

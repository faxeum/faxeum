export const TOPICS = [
  'identity',
  'health',
  'money',
  'people',
  'places',
  'work',
  'beliefs',
  'crypto',
  'habits',
  'other',
] as const;
export type Topic = (typeof TOPICS)[number];

/** Special categories of personal data (GDPR articles 9 and 10). */
export const SENSITIVE = [
  'health',
  'religion',
  'politics',
  'sexuality',
  'ethnicity',
  'union',
  'biometrics',
  'criminal',
] as const;
export type Sensitive = (typeof SENSITIVE)[number];

/** 'street': an address, postcode or coordinates. 'city': a named place no finer than a neighborhood. */
export type LocationPrecision = 'city' | 'street';

export interface Classification {
  /** Most likely first. Always at least one; 'other' when nothing fits. */
  topics: Topic[];
  sensitive: Sensitive[];
  location: LocationPrecision | null;
}

type Weights = Partial<Record<Exclude<Topic, 'other'>, number>>;

interface Rule {
  re: RegExp;
  w: Weights;
  flag?: Sensitive;
  /** A match is ignored when the text before it matches this ("is a therapist" is work, not health). */
  unless?: RegExp;
}

const rule = (re: RegExp, w: Weights, flag?: Sensitive, unless?: RegExp): Rule => ({
  re: new RegExp(re.source, `${re.flags.replace('g', '')}g`),
  w,
  flag,
  unless,
});

const NATIONS =
  'american|british|english|scottish|welsh|irish|canadian|australian|mexican|brazilian|argentin(?:e|ian)|colombian|chilean|peruvian|venezuelan|cuban|puerto rican|dominican|jamaican|haitian|portuguese|spanish|french|german|italian|dutch|belgian|swiss|austrian|polish|czech|hungarian|romanian|bulgarian|greek|turkish|ukrainian|russian|swedish|norwegian|danish|finnish|icelandic|lebanese|syrian|iranian|persian|iraqi|israeli|palestinian|egyptian|moroccan|algerian|tunisian|nigerian|ghanaian|kenyan|ethiopian|somali|south african|indian|pakistani|bangladeshi|sri lankan|nepali|chinese|taiwanese|japanese|korean|vietnamese|thai|filipino|indonesian|malaysian|singaporean|arab|african|asian|european|latino|latina|hispanic|jewish|black|white';

const FAMILY =
  'wife|husband|spouse|partner|boyfriend|girlfriend|fianc[eé]e?|ex|ex-\\w+|mom|mum|mother|dad|father|parents?|sister|brother|siblings?|sons?|daughters?|kids?|child|children|baby|twins?|grand\\w+|aunt|uncle|cousins?|niece|nephew|in-laws?|step\\w+|friends?|roommates?|flatmates?|housemates?|neighbou?rs?|dogs?|cats?|pets?|puppy|kitten|family';

// The fact is about someone else ("Their sister ...", "Sam's dog ...", "My mom ..."), so it goes under people.
const ABOUT_SOMEONE_ELSE = new RegExp(
  `^(?:the user'?s|user'?s|their|his|her|my|your|(?!(?:it|that|what|there|here|who|he|she|let|where|how)'s)[a-z]+'s)\\s+(?:(?:older|younger|little|big|baby|best|old|new|late|twin|eldest|oldest|youngest|middle|ex-?)\\s+)*(?:${FAMILY})\\b`,
);

const AGE = new RegExp(
  [
    '\\b\\d{1,2}[- ]years?[- ]old\\b(?![- ](?:son|daughter|kid|child|boy|girl|dog|cat|car|laptop|niece|nephew|brother|sister))',
    '\\b(?:aged?|turn(?:ed|s|ing)?)\\s+\\d{1,2}\\b',
    "\\b(?:i'm|i am|you're|you are|is|are)\\s+(?:about |around |nearly |almost )?\\d{1,2}\\b(?!\\s*(?:%|percent|k\\b|minutes|mins|hours|hrs|days|weeks|months|kg|lbs?|km|miles|times|am\\b|pm\\b|feet|ft|cm|years?\\b(?! old)))",
    '\\bin (?:their|her|his|my|your) (?:early |mid-?|late )?(?:teens|twenties|thirties|forties|fifties|sixties|seventies|eighties|[2-8]0s)\\b',
  ].join('|'),
);
const SOMEONE_ELSES_AGE =
  /\b(?:has|have|had|owns?|with|adopted|got|getting) (?:a|an|two|three|\d+)\s*$|\b(?:account|car|laptop|phone|house|apartment|flat|dog|cat|puppy|kitten|sons?|daughters?|kids?|child(?:ren)?|baby|brother|sister|mom|mum|mother|dad|father|niece|nephew|grand\w+|partner|wife|husband|business|company|startup|plant|streak|relationship|marriage|subscription|address|number|code|floor|room|street|route|gate|seat|level|chapter|page|size|score|rating|grade|version)\b/;

const ROLE_VERBS =
  "trained as|training (?:to be|as)|studying to be(?:come)?|wants to be(?:come)?|became|is|am|are|was|i'm|you're";
const ROLE_LEAD = `(?:works? as|working as|job as|${ROLE_VERBS}) (?:a|an) (?:[a-z-]+ )?`;
const HEALTH_ROLES =
  'therapist|psychologist|psychiatrist|counsell?or|physician|gp|dentist|surgeon|physiotherapist|physio|midwife|dietitian|nutritionist|optometrist';
const IN_A_ROLE = new RegExp(`\\b(?:${ROLE_LEAD}|as (?:a|an) (?:[a-z-]+ )?)$`);
const IN_AN_INDUSTRY =
  /\b(?:works?|working|job(?: offer)?|jobs|career|role|offer|internship|degree|studies|studying|major(?:ed)?|background) (?:in|at|for|from) [^.;,]{0,30}$/;

const RULES: Rule[] = [
  // identity
  rule(
    /\bname(?: is|:)|\b(?:full|first|last|legal|middle|real) name\b|\bsurname\b|\b(?:go|goes|going) by\b|\bnickname\b|\bto be (?:called|addressed as)\b|\baddressed as\b|\bcall (?:me|them|him|her)\b/,
    { identity: 4 },
  ),
  rule(AGE, { identity: 3 }, undefined, SOMEONE_ELSES_AGE),
  rule(
    /\bbirthday(?: is|:| on)\b|\bdate of birth\b|\bbirth ?date\b|\bborn (?:on|in) (?:\d|january|february|march|april|may|june|july|august|september|october|november|december)|\b(?:zodiac|star) sign\b|\b(?:is an?|sign is) (?:aries|taurus|gemini|cancer|leo|virgo|libra|scorpio|sagittarius|capricorn|aquarius|pisces)\b(?! (?:advanced|pro|ultra|app|user|subscriber|survivor|patient|diagnosis))/,
    { identity: 4 },
  ),
  rule(/\bborn (?:and raised )?in\b/, { identity: 3, places: 1 }),
  rule(/\bpronouns?\b|\b(?:she|he|they)\/(?:her|him|them)\b|\bgender\b|\bidentif(?:y|ies) as\b/, {
    identity: 4,
  }),
  rule(
    /\b(?:gay|lesbian|bisexual|queer|asexual|pansexual|homosexual|heterosexual|lgbtq?\+?|transgender|trans (?:man|woman|person)|non-?binary|genderqueer|came out|coming out|sexual orientation|sexuality|same-sex|sex life|kinks?|polyamor(?:ous|y))\b/,
    { identity: 4 },
    'sexuality',
  ),
  rule(
    new RegExp(
      `\\bethnic(?:ity|ities)?\\b|\\bracial\\b|\\bheritage\\b|\\bdescent\\b|\\bancestry\\b|\\bbiracial\\b|\\bmixed[- ]race\\b|\\bmultiracial\\b|\\bperson of colou?r\\b|\\bbipoc\\b|\\bblack (?:british|american|woman|man|person|people|community|canadian|african)\\b|\\bafrican[- ]american\\b|\\bhispanic\\b|\\blatin[oax]\\b|\\blatine\\b|\\bchicano\\b|\\b(?:${NATIONS})[- ]american\\b|\\bindigenous\\b|\\bnative american\\b|\\bfirst nations\\b|\\baboriginal\\b|\\bm[aā]ori\\b|\\bromani\\b|\\b(?:half|part|quarter) (?:${NATIONS})\\b|\\b\\d{1,3}% (?:${NATIONS})\\b|\\b(?:${NATIONS}) (?:descent|heritage|ancestry|background|roots)\\b`,
    ),
    { identity: 4 },
    'ethnicity',
  ),
  rule(
    new RegExp(
      `\\b(?:is|am|are|i'm|you're) (?:originally |half |part )?(?:${NATIONS.replace('|black|white', '')})\\b`,
    ),
    { identity: 3 },
  ),
  rule(
    /\bcitizen(?:ship)?\b|\bnationality\b|\bpassport\b|\bvisa\b(?! (?:card|debit|credit))|\bgreen card\b|\bimmigration status\b|\bresiden(?:cy|t) permit\b/,
    { identity: 3 },
  ),
  rule(
    /\b(?:speaks?|fluent in|native language|mother tongue|first language|native (?:[a-z]+ )?speaker|bilingual|trilingual|multilingual)\b/,
    { identity: 3 },
  ),
  rule(
    /\b(?:introvert(?:ed)?|extrovert(?:ed)?|ambivert|mbti|myers-briggs|personality type|enneagram|[ei][ns][tf][jp]|left-handed|right-handed|height|eye colou?r|hair colou?r|wears glasses)\b|\d'\d/,
    { identity: 3 },
  ),
  rule(
    /\b(?:email address|email is|phone number|mobile number|username|handle is|social security|ssn|national id|id number|driver'?s licen[cs]e)\b/,
    { identity: 3 },
  ),
  rule(
    /\b(?:arrest(?:ed)?|criminal (?:record|history|charges?|conviction)|convict(?:ed|ion)|felony|felon|misdemeanou?r|dui|dwi|jail|prison|incarcerat\w+|parole|sentenced|charged with|pleaded guilty|police record|expunged|restraining order)\b|\bprobation\b(?! period| at work| at (?:my|their|his|her|your) (?:new )?job)/,
    { identity: 4 },
    'criminal',
  ),
  rule(
    /\b(?:biometric\w*|fingerprints?|face id|facial recognition|face scan|iris scan|retina\w* scan|voice ?prints?|voice id|palm scan|dna|genetic\w*|genome|23andme|ancestrydna)\b/,
    { identity: 1 },
    'biometrics',
  ),

  // health
  rule(
    /\b(?:adhd|autis(?:m|tic)|asperger'?s|depress(?:ion|ed|ive)|bipolar|ocd|ptsd|schizo\w*|insomnia|migraines?|asthma|diabet(?:es|ic)|celiac|coeliac|crohn'?s|colitis|ibs|eczema|psoriasis|arthritis|cancer|chemo(?:therapy)?|tumou?r|leukemia|lymphoma|hiv|hepatitis|epilep(?:sy|tic)|seizures?|allerg(?:y|ies|ic)|intoleran(?:t|ce)|hypertension|blood pressure|cholesterol|thyroid|hashimoto'?s|pcos|endometriosis|covid|fibromyalgia|chronic (?:pain|fatigue|illness|condition)|back pain|knee pain|tinnitus|concussion|scoliosis|an(?:a)?emi[ac]|deficien(?:t|cy)|eating disorder|anorexi[ac]|bulimi[ac]|panic attacks?|burn-?out|burnt out|burned out|alzheimer'?s|dementia|parkinson'?s|heart (?:attack|condition|disease)|sleep apnea|dyslexi[ac]|dyspraxi[ac]|disabilit(?:y|ies)|disabled|wheelchair|hearing aids?|deaf|mental health|anxiety|hay ?fever|brca|infections?|pneumonia|bronchitis|sinusitis|strep|uti|flu|vertigo|gout|glaucoma|cataracts?|lupus|multiple sclerosis|stroke|acne|rosacea|fibroids|hernia|herniated|sciatica|tendonitis|carpal tunnel|long covid|shingles|kidney disease|cirrhosis|stds?|stis?|herpes|hpv|osteoporosis|dyscalculia|tourette'?s|stutter\w*|personality disorder|bpd|social anxiety|phobias?|self-harm|suicidal|colou?r ?blind\w*|chronic \w+)\b/,
    { health: 4 },
    'health',
  ),
  rule(
    new RegExp(
      `\\b(?:therapy|counsel(?:l)?ing|psychiatr\\w+|medications?|meds|antibiotics?|antihistamines?|steroids?|painkillers?|ibuprofen|paracetamol|acetaminophen|opioids?|statins?|beta blockers?|blood thinners?|melatonin|supplements?|vitamins?|iron tablets|chiropractor|acupuncture|contact lenses|invisalign|root canal|colonoscopy|mammogram|pap smear|check-?ups?|physical exam|eye exam|prescri(?:bed|ption)|dosage|antidepressants?|ssris?|sertraline|zoloft|prozac|fluoxetine|lexapro|escitalopram|citalopram|adderall|ritalin|vyvanse|concerta|methylphenidate|metformin|insulin|ozempic|wegovy|semaglutide|mounjaro|tirzepatide|levothyroxine|inhaler|epipen|birth control|contracepti(?:on|ve)|hormone (?:therapy|replacement)|surgery|surgical|post-?op|physiotherapy|rehab|in recovery|sober|sobriety|side effects?|diagnos(?:is|ed)|symptoms?|blood (?:tests?|work|sugar|type)|bloodwork|mri|x-?rays?|ct scan|ultrasound|biopsy|vaccin\\w+|flu shot|sick (?:leave|day|note)|hospitali[sz]ed|in (?:the )?hospital|hospice|palliative|terminally ill|intensive care|icu|nursing home|care home|hospital (?:stay|visit|bills?)|emergency room|er|a&e|urgent care|dental|orthodont\\w+|dermatolog\\w+|cardiolog\\w+|neurolog\\w+|oncolog\\w+|gyn(?:a)?ecolog\\w+|ob-?gyn|${HEALTH_ROLES}|\\d+\\s?mg)\\b`,
    ),
    { health: 4 },
    'health',
    IN_A_ROLE,
  ),
  rule(
    /\b(?:(?:saw|see|sees|seeing|visit(?:ed|ing|s)?|booked|book) (?:a |the |my |their |your |her |his )?(?:doctor|specialist)|doctor (?:said|says|told|recommended|prescribed)|doctor'?s (?:appointment|visit|note)|(?:went|go|goes|going|rushed|taken|admitted) to (?:the |a |an )?(?:[a-z]+ )?(?:hospital|clinic))\b/,
    { health: 4 },
    'health',
  ),
  rule(
    /\b(?:pregnan(?:t|cy)|trying to conceive|ivf|fertility|miscarriage|abortion(?! (?:rights|laws?|bans?|access|policy))|post-?partum|menopaus\w*|perimenopaus\w*|menstrua\w+|period (?:pain|cramps)|due date|maternity(?! leave))\b/,
    { health: 4 },
    'health',
  ),
  rule(
    /\b(?:addict(?:ion|ed)|alcoholi\w+|(?:quit|stop(?:ped)?|cut(?:ting)? (?:back|down) on) (?:smoking|drinking|vaping|alcohol|nicotine)|smok(?:es|er|ing)|vap(?:e|es|ing)|nicotine|cigarettes?)\b/,
    { health: 4 },
    'health',
  ),
  rule(
    /\b(?:weight loss|lose weight|losing weight|bmi|calorie (?:deficit|counting)|trouble sleeping|can't sleep|headaches?|injur(?:y|ies|ed)|sprain(?:ed)?|torn (?:acl|meniscus|ligament|muscle)|fractur(?:e|ed)|broke (?:their|my|his|her|your) (?:arm|leg|wrist|ankle|foot|hand|toe|finger|nose|rib)|broken (?:arm|leg|wrist|ankle|foot|hand|toe|finger|nose|ribs?|bone|collarbone)|(?:appendix|gallbladder|tonsils|wisdom teeth) (?:removed|out)|kidney stones?|stitches|crutches|acl|(?<!public )health(?! insurance| policy| economics| sciences?| informatics| industry| sector| tech| startup| company| app| care))\b/,
    { health: 3 },
    'health',
  ),

  // money
  rule(
    /\b(?:salary|income|earn(?:s|ed|ing)?|wages?|paycheck|payslip|take-home|payday|gets? paid|got paid|bonus|budget\w*|savings?|debts?|loans?|owes?|owed|borrowed (?:money|\d)|mortgage|rent|rents|credit (?:card|score|limit)|(?<!(?:food|blood|river|west) )bank(?:s|ing)?(?! holiday)|account balance|(?:joint|checking|current|bank|savings|brokerage) accounts?|overdraft|stock options|rsus?|vesting|equity|alimony|child support|tuition|scholarships?|gambling|betting|sportsbook|casino|invest(?:s|ed|ing|ments?|ors?)?|(?<!(?:design|art|creative|ux|photography|writing) )portfolio|stocks?|shares (?:of|in)|shareholder|etfs?|index funds?|mutual funds?|401\(?k\)?|ira|roth|isa|tfsa|rrsp|superannuation|brokerage|high-yield|bonds?|pension|tax(?:es)?|irs|hmrc|net worth|inheritance|refinanc\w+|interest rate|emergency fund|medical (?:bills|debt|expenses)|pay(?:s|ing)? (?:their |my |your |his |her |the )?(?:\w+ )?(?:bills|rent|tuition|debts?)|financ(?:e|es|ial)|money|monzo|revolut|venmo|paypal|zelle|klarna|ynab|cash app)\b/,
    { money: 3 },
    undefined,
    IN_AN_INDUSTRY,
  ),
  rule(/\b(?:a|pay|salary|\d+%) raise\b|\b(?:save|saving|saves) (?:up )?(?:for|money)\b/, { money: 3 }),
  rule(
    /\b(?:spen(?:d|ds|ding|t) (?:too much |a lot |less |more |around |about |over |under )?(?:on|money|[$€£]|\d)|expenses?|bills?|payments?|subscriptions?|costs?|price[sd]?|insurance|afford\w*|cheap\w*|expensive|frugal|retire\w*|paid off|paying off|pays? off|pays? for|dcas?|invoices?|side (?:income|hustle))\b|[$€£¥₹]\s?\d|\d\s?(?:usd|eur|gbp|aud|cad|idr|inr|jpy)\b/,
    { money: 2 },
  ),

  // people
  rule(
    /\b(?:wife|husband|spouse|partner(?!ship)|boyfriend|girlfriend|fianc[eé]e?|married|marriage|engaged(?! (?:with|in))|divorc\w+|separated|widow\w*|dating|break-?up|broke up|split up|single (?:parent|mom|mum|dad|father|mother)|nanny|babysitter|childcare|daycare|kindergarten|preschool|dating apps?|(?:is|am|are|i'm|you're) single\b|(?:looking|wants?|ready|started|going) to date\b|ex-(?:wife|husband|partner|boyfriend|girlfriend)|mom|mum|mother|dad|father|parents?|sister|brother|siblings?|sons?|daughters?|kids?|child(?:ren)?|baby|babies|toddler|teen(?:ager)?s?|grandma|grandmother|grandpa|grandfather|grandparents?|grandchild\w*|grandkids?|aunt|uncle|cousins?|niece|nephew|in-laws?|stepson|stepdaughter|stepmom|stepmother|stepdad|stepfather|twins?|family|co-parent\w*|relationship|long-distance|wedding|anniversary|best friend|friends?|roommates?|flatmates?|housemates?|neighbou?rs?|bff)\b/,
    { people: 3 },
  ),
  rule(
    /\b(?:dogs?|puppy|puppies|cats?|kittens?|pets?(?! peeve)|parrots?|hamsters?|rabbits?|bunny|goldfish|tortoise|turtle|guinea pig|ferret|lizard|golden retriever|labrador|corgi|poodle|beagle|terrier|husky|dachshund|chihuahua|retriever|tabby|greyhound|whippet|spaniel|collie|shepherd|bulldog|pug|schnauzer|rottweiler|doberman|maine coon|siamese|ragdoll|rescue (?:dog|cat|pup))\b/,
    { people: 3 },
  ),
  rule(/\b(?:caregiver|carer|takes care of|looks after|caring for)\b/, { people: 3 }),
  rule(/\b(?:co-?workers?|colleagues?|boss|manager|team ?mates?|mentor)\b/, { people: 1 }),

  // places
  rule(
    /\b(?:liv(?:e|es|ed|ing) (?:in|at|on|near|by|outside|close to|downtown|abroad|about|around)|based (?:in|out of)|resid(?:e|es|ing|ent of)|hometown|home town|grew up|raised in|moved (?:to|from|back|into)|moving (?:to|back)|relocat\w+|from (?:a |the )?(?:small )?(?:town|village|city|suburb)|neighbou?rhood|district|suburbs?|time ?zone|location|abroad|expat|you're in|you are in)\b/,
    { places: 3 },
  ),
  rule(
    /\bcommut\w+/,
    { places: 2 },
    undefined,
    /\b(?:while|on (?:the|their|my|your|his|her)|during (?:the|their|my|your|his|her))\s+$/,
  ),
  rule(
    /\b(?:apartment|flat(?! white| rate| fee)|house(?! (?:music|party|plants?|chores|keeping|hold))|condo|bedroom|floor|garden|backyard|balcony|landlord|tenant|elevator|moved in|downtown)\b/,
    { places: 2 },
  ),
  rule(
    /\b(?:travel\w*|trips?|vacation\w*|holidays? (?:in|to)|visit(?:s|ed|ing)? (?:their |my |your |his |her )?(?:\w+ )?(?:family|friends|parents|grandparents|relatives|in-laws)|been to|visit(?:s|ed|ing)? (?:every|each|once a|twice a)|flights? (?:to|from)|fl(?:y|ies|ying|ew) (?:to|from|out|back)|road trip|itinerary|backpacking|staying in|stayed in|spen(?:d|ds|ding|t) (?:the |next |this |last )?(?:summer|winter|spring|autumn|fall|christmas|holidays|week|month|year|january|february|march|april|may|june|july|august|september|october|november|december) (?:in|with)|hotel|airbnb|airport|layover)\b/,
    { places: 3 },
  ),

  // work
  rule(
    /\b(?:works? (?:as|at|for|in|on|with|from)|working (?:as|at|for|on|in|from)|at work|day job|jobs?|employ(?:ed|er|ers|ee|ees|ment)|unemploy\w+|careers?|profession(?:al|ally)?|occupation|(?:new|current|first|dream) role|promot(?:ed|ion)|hired|laid off|layoffs?|fired|resign\w*|notice period|interview(?:s|ing|ed)?|r[eé]sum[eé]|cv|linkedin|start-?ups?|founders?|co-?founder|ceo|cto|cfo|coo|vp|director|engineer\w*|developers?|programmer|designers?|product manager|project manager|analysts?|consultants?|freelanc\w+|contractors?|self-employed|business(?:es)?|compan(?:y|ies)|clients?|office|co-?working|remote(?:ly)?|hybrid|wfh|shifts?|on call|team lead|manag(?:e|es|ing) (?:a |the )?team|reports? to|direct reports?|performance review|(?:parental|maternity|paternity) leave|negotiat\w+ (?:a |an |the |their |my |your )?(?:job |salary |contract )?(?:offer|salary|raise|contract)|part-time|full-time|one-on-ones|1:1s|onboarding|conferences?|deadlines?|sprints?|stand-?ups?|okrs?|kpis?|investors?|seed round|series [abc]|fundrais\w+|saas|b2b|mvp|side projects?|product launch|small business|non-?profit|etsy (?:shop|store)|paralegal|law firm|nurses?|teach(?:es|er|ers|ing)?|taught|professor|lecturer|tutors?|lawyer|attorney|accountant|surgeon|pharmacist|chef|barista|cashier|electrician|plumber|carpenter|mechanic|architect|journalist|writer|editor|copywriter|translator|interpreter|photographer|videographer|content creator|influencer|youtuber|streamer|marketer|marketing|sales|recruiter|human resources|scientist|researcher|research (?:job|role|lab|group|project|assistant)|postdoc|interns?(?:hip)?|apprentice\w*|(?:uber|lyft|delivery|bus|truck|taxi|cab|ride-?share) driver)\b/,
    { work: 3 },
  ),
  rule(
    new RegExp(
      `\\b(?:${ROLE_VERBS}) (?:a|an) (?:[a-z-]+ )?(?:${HEALTH_ROLES}|doctor|nurse|paramedic|vet|veterinarian|pharmacist|radiologist|anesthesiologist|anaesthetist)\\b`,
    ),
    { work: 4 },
  ),
  rule(
    /\b(?:studying|studies|study(?:ing)? for|degree|bachelor'?s|master'?s|msc|mba|phd|doctorate|thesis|dissertation|university|college|exams?|bootcamp|certification|cpa|cfa|bar exam|semester|graduat\w+|alumn\w+|homework|coursework|lectures?|students?)\b/,
    { work: 3 },
  ),
  rule(/\b(?:school|course)\b/, { work: 2 }),
  rule(
    /\b(?:figma|sketch|notion|jira|asana|trello|linear|confluence|slack|microsoft teams|excel|spreadsheets?|powerpoint|google docs|salesforce|hubspot|github|gitlab|vs ?code|xcode|kubernetes|k8s|docker|aws|gcp|azure|terraform|postgres\w*|mysql|mongodb|redis|graphql|apis?|react|next\.?js|node\.?js|vue|angular|svelte|django|flask|rails|laravel|python|javascript|typescript|java|kotlin|swift|golang|rust|c\+\+|php|ruby|scala|sql|code|coding|programming|deploy\w*|repos?|repositor(?:y|ies)|codebase|backend|frontend|full-?stack|devops|machine learning|data science|llms?|crm|erp)\b/,
    { work: 2 },
  ),
  rule(/\b(?:meetings?|presentations?|emails|reports?|projects?|team)\b/, { work: 1 }),

  // beliefs
  rule(
    /\b(?:christian\w*|catholic\w*|protestant|evangelical|baptist|methodist|lutheran|anglican|presbyterian|pentecostal|mormon|lds|latter-day saints|jehovah'?s? witness\w*|muslim|islam\w*|jewish|judaism|hindu\w*|buddhis\w+|sikh\w*|jain\w*|pagan\w*|wicca\w*|atheis\w+|agnostic\w*|spiritual\w*|religio\w+|faith|church\w*|mosque|synagogue|temple(?! run)|pray\w*|bible|scripture|quran|qur'an|koran|torah|talmud|ramadan|eid|diwali|hanukkah|chanukah|passover|yom kippur|rosh hashanah|sabbath|shabbat|kosher|halal|god|jesus|christ|allah|devout|tarot|baptized|baptised|bar mitzvah|bat mitzvah|imam|pastor|priest|rabbi|monk|nun|missionary|pilgrimage|hajj|umrah)\b|\b(?:goes to|go to|attends?|went to) mass\b|\bmass (?:on|every)\b|\blent\b(?! (?:me|him|her|them|us|money|out|it))/,
    { beliefs: 4 },
    'religion',
  ),
  rule(
    /\b(?:vot(?:e|es|ed|er|ers|ing)|ballot|elections?|democrats?|democratic party|republicans?|gop|labou?r (?:party|voter|supporter|member|mp|government|leader)|tory|tories|conservative party|liberal democrats?|lib dems?|green party|reform uk|socialis\w+|communis\w+|libertarian\w*|marxis\w+|anarchis\w+|left-wing|right-wing|leftist|centrist|far-right|far-left|maga|politic\w+|parliament|congress\w*|senator|mp|city council|protest(?:s|ed|ing|ers?)?|activis\w+|petitions?|rall(?:y|ies)|representatives?|congress(?:man|woman)|council(?:lor|member)|mayor|governor|campaign(?:s|ing)?|canvass\w*|caucus|midterms|referendum|brexit|(?:housing|climate|drug|tax|immigration|foreign) policy|policies|(?:lgbtq?|trans|women's|workers'|voting|civil) rights|pro-choice|pro-life|abortion (?:rights|laws?|bans?|access|policy)|gun (?:rights|control)|immigration (?:policy|law|reform)|refugee (?:rights|policy)|human rights|feminis\w+|black lives matter|blm)\b|\b(?:is|am|are|i'm|you're|they're|considers? (?:themselves|themself|himself|herself|myself|yourself)|identif(?:y|ies) as) (?:a |an )?(?:[a-z-]+ )?(?:conservative|liberal|progressive|moderate)\b(?!\s+(?:arts?|drinker|amount|estimate|use|portion|investor|approach|dose|diet|exercise))|\bmarch(?:ed|ing)? (?:for|against)\b|\b(?:a|the) (?:[a-z-]+ )?march\b(?! \d)/,
    { beliefs: 4 },
    'politics',
  ),
  rule(
    /\b(?:believ\w+|beliefs?|values|philosoph\w+|ethic\w*|moral\w*|stoic\w*|principles?|cares? (?:a lot |deeply |a great deal )?about|passionate about|advocat\w+|opposes?|donat\w+|charit\w+|volunteer\w*|good causes|causes (?:like|such as)|(?:is |are |am )?(?:strongly |firmly )?(?:opposed to|against) (?!the clock)|supports? (?:\w+ )?(?:rights|reform|policy|movement|cause|ban|legislation)|karma|manifest(?:ing|ation)|sustainab\w+|climate change|environmentalis\w+|animal (?:welfare|rights|testing)|privacy|astrology|horoscopes?|conspirac\w+|views? on|stance on|worldview)\b/,
    { beliefs: 3 },
  ),
  rule(
    /\b(?:thinks?(?! of| about)|opinions?|feels (?:that|strongly)|is convinced|skeptic\w*|sceptic\w*|distrust\w*)\b/,
    { beliefs: 2 },
  ),
  rule(
    /^(?:the user |user |you |i |they |sam )?(?:strongly |firmly )?(?:believes?|thinks?|feels? (?:that|strongly)|is convinced|is (?:skeptical|sceptical) (?:of|about)|opposes?)\b/,
    { beliefs: 2 },
  ),
  rule(/\b(?:better than|overrated|underrated|should)\b/, { beliefs: 1 }),

  // crypto
  rule(
    /\b(?:crypto\w*|bitcoin|btc|ethereum|eth|ether|solana|sol|usdc|usdt|tether|stablecoins?|altcoins?|memecoins?|meme ?coins?|shitcoins?|nfts?|defi|dex|dexes|uniswap|sushiswap|pancakeswap|raydium|pump\.fun|aave|lido|eigenlayer|airdrops?|metamask|phantom|rabby|coinbase|binance|kraken|bybit|okx|bitget|kucoin|ledger (?:nano|wallet|live|device|stax|flex)|hardware wallet|cold wallet|hot wallet|trezor|seed phrase|recovery phrase|private keys?|on-?chain|blockchain|web3|daos?|(?:re|liquid )?stak(?:ing|ed)|restak\w*|lsts?|lrts?|multisig|gnosis safe|safe wallet|ordinals|inscriptions|bnb|avax|aptos|chainlink|shib|pepe|bonk|validators?|yield farm\w*|liquidity|airdrop\w*|access to (?:an? |their |my |your |the )?(?:old |\w+ )?wallet|gas fees?|gwei|layer ?2|l2s?|rollups?|arbitrum|optimism|polygon|matic|zksync|starknet|polkadot|cardano|xrp|dogecoin|doge|hodl\w*|degens?|rug(?:ged| ?pull)|bull run|bear market|bull market|satoshi|sats|halving|smart contracts?|solidity|erc-?20|erc-?721|ens|wallet address|robinhood chain|hyperliquid|perps?|ftx|proof[- ]of[- ](?:stake|work)|token (?:launch|sale|price|holders|swap)|tokens? on|base (?:chain|network)|wallet (?:got |was )?drained|drained (?:their|my|your|his|her) wallet|(?:malicious|unlimited|token) approvals?|revoke\.cash)\b|\.eth\b|\b0x[0-9a-f]{6,}/,
    { crypto: 4 },
  ),
  rule(/\b(?:stak(?:e|es|ed)|bridg(?:e|es|ed|ing)|mining|miner)\b/, { crypto: 1 }),

  // habits
  rule(
    /\b(?:answers?|responses?|replies|explanations?|bullet points?|tone|concise|step-by-step|(?:uk|us|british|american|australian) (?:spelling|english)|metric|imperial|emojis?|formatting|markdown|code examples?|cite sources|citations?|casual(?:ly)?|formal(?:ly)?|plain (?:english|language)|jargon|tl;?dr|verbose|lowercase|writing style|writes in|dark mode|light mode|clarifying questions|follow-up questions|(?:wants?|asks?|tells?|prefers?) (?:you|claude|chatgpt|gemini|meta ai|the assistant|it) to|to-do lists?|time[- ]blocking|pomodoro|plan(?:s|ning)? (?:their|my|your|the) (?:week|day|month|weekends?))\b/,
    { habits: 3 },
  ),
  rule(
    /\b(?:prefers?|preference|likes?|loves?|enjoys?|hates?|dislikes?|can't stand|favou?rite|fan of|big fan|obsessed with|follows|into (?:[a-z]+ )?(?:music|games|films|movies|books|cooking|running|hiking))\b/,
    { habits: 2 },
  ),
  rule(
    /\b(?:every (?:morning|day|night|evening|week|weekend|sunday|monday|tuesday|wednesday|thursday|friday|saturday)|each (?:morning|day|night)|daily|weekly|nightly|routine|habits?|usually|tends? to|often|always|never|most (?:evenings|mornings|days|weekends|nights)|on weekends|on (?:mon|tues|wednes|thurs|fri|satur|sun)days?|twice a (?:week|day)|\d+ times a (?:week|day)|wakes? up|bedtime|goes to bed|goes to sleep|night owl|early bird|morning person|naps?|sleeps?|sleeping|hours (?:of sleep|a night)|cold showers?|cold plunges?|sauna|skincare|makeup|minimalis\w+|late at night|walks? (?:the|their|my|your|his|her) dogs?|dry january|no-alcohol|alcohol-free)\b/,
    { habits: 2 },
  ),
  rule(
    /\b(?:coffee|espresso|latte|flat whites?|cappuccino|tea|matcha|caffeine|drinks?|beer|wine|cocktails?|cook(?:s|ing)?|bak(?:e|es|ing)|recipes?|sourdough|bread|meal[- ]?prep\w*|vegetarian|vegan|pescatarian|keto|paleo|intermittent fasting|fasting(?! (?:during|for) ramadan)|no-sugar|sugar-free|diet|snacks?|spicy|cuisine|food|restaurants?|takeout|takeaway|breakfast|lunch|dinner|pizza|sushi|ramen|tacos|chocolate|oat milk|sweet tooth|desserts?|candy|sweets|junk food|fast food)\b/,
    { habits: 2 },
  ),
  rule(
    /\b(?:gym|work(?:s|ed|ing)? out|workouts?|exercis\w+|runs?(?! (?:a|an|the|their|my|his|her|your|our|out)\b)|running|runner|jog\w*|marathon|5k|10k|triathlon|cycl(?:es|ing|ist)|bik(?:e|es|ing)|e-?bikes?|swim\w*|yoga|pilates|crossfit|lift(?:s|ing)? weights|weightlifting|climb\w*|boulder\w*|hik(?:e|es|ing)|surf\w*|skiing|snowboard\w*|skat\w+|dance|dancing|ballet|strava|peloton|training for)\b/,
    { habits: 2 },
  ),
  rule(
    /\b(?:tennis|padel|squash|badminton|golf|football|soccer|basketball|baseball|volleyball|rugby|cricket|hockey|boxing|martial arts|karate|judo|jiu-jitsu|bjj|formula 1|f1|nba|nfl|nhl|mlb|ufc|premier league|champions league|world cup|esports)\b/,
    { habits: 1 },
  ),
  rule(
    /\b(?:hobb\w+|reads?|reading|books?|novels?|audiobooks?|kindle|podcasts?|listens? to|music|playlists?|vinyl|concerts?|festivals?|(?<!apple |smart)watch(?:es|ing)?(?! (?:face|strap|band))|binge\w*|tv|tv shows?|movies?|films?|cinema|anime|manga|k-?dramas?|documentaries|video games|board games|gaming|gamer|plays?|playing|chess|crosswords?|sudoku|puzzles?|guitar|piano|drums|violin|ukulele|sings|singing|choir|drawing|painting|sketching|photography|knit\w*|crochet\w*|sewing|pottery|ceramics|woodwork\w*|gardening|houseplants?|plants|journal\w*|meditat\w+|collects?|collecting|lego|duolingo|learning (?:spanish|french|portuguese|japanese|german|italian|korean|mandarin|chinese|arabic|a language)|social media|instagram|tiktok|reddit|screen time|scrolling|shopping(?! for)|thrift\w*|netflix|spotify|youtube|hulu|disney\+|prime video)\b/,
    { habits: 2 },
  ),
  rule(/\b(?:by (?:train|bus|bike|car|tube|metro|subway)|e-?scooter|drives to)\b/, { habits: 1 }),
];

const UNION =
  /\b(?:trade union|labou?r union|union (?:member\w*|dues|rep\w*|steward|organi[sz]\w+)|(?:teachers'?|nurses'?|workers'?|their|a|the) union|unioni[sz]ed|shop steward|collective bargaining|teamsters|unison|afl-cio|seiu|uaw|on strike|picket line)\b/;

// Ties go to the more specific topic.
const PRIORITY: readonly Topic[] = [
  'crypto',
  'health',
  'beliefs',
  'identity',
  'money',
  'people',
  'places',
  'work',
  'habits',
];

const HEADINGS: ReadonlyArray<[Topic, RegExp]> = [
  ['crypto', /crypto|web3|blockchain|wallet|defi|nft|token/],
  ['health', /health|medical|wellbeing|well-being|wellness/],
  ['money', /money|financ|budget|income|spending|invest|expense|bank/],
  ['people', /people|relationship|family|friend|social|household|pets?\b|partner|contacts/],
  ['places', /place|location|home|travel|where|residence|geograph|living/],
  [
    'work',
    /work|career|job|professional|education|stud(?:y|ies)|school|project|business|occupation|employ|skills/,
  ],
  ['beliefs', /belief|values|religio|faith|politic|opinion|views|worldview|causes/],
  [
    'habits',
    /habit|routine|preference|interest|hobb|lifestyle|likes|taste|food|diet|media|entertainment|communication|style|instruction|response|activit|fitness|sport|leisure/,
  ],
  ['identity', /identity|about (?:you|me|the user)|basics|demographic|profile|who you are|^name/],
  ['other', /other|misc|anything else|general|metadata|usage|account/],
];

/** Maps a heading in a pasted answer ("Health & wellbeing", "## Work context") to a topic. */
export function topicForHeading(heading: string): Topic | null {
  const text = heading.toLowerCase().trim();
  for (const [topic, re] of HEADINGS) if (re.test(text)) return topic;
  return null;
}

const NOT_PLACES =
  /^(?:January|February|March|April|May|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|I|The|A|An|My|Their|ChatGPT|Claude|Gemini|Meta|Google|Apple|Amazon|Microsoft|Netflix|Spotify|Figma|Notion|Slack|Python|TypeScript|JavaScript|English|Spanish|Portuguese|French|German|Airbnb|Airbnbs|Uber|Christmas|Easter|Thanksgiving|Ramadan|Q[1-4]|ER|ICU|GP|HR|IT|AI|UI|UX|DMs?)$/;

const PLACE_NAMES = [
  // countries and regions
  'Afghanistan|Albania|Algeria|Argentina|Armenia|Australia|Austria|Azerbaijan|Bali|Bangladesh|Belarus|Belgium|Bolivia|Bosnia|Brazil|Bulgaria|Cambodia|Cameroon|Canada|Chile|China|Colombia|Costa Rica|Croatia|Cuba|Cyprus|Czechia|Czech Republic|Denmark|Dominican Republic|Ecuador|Egypt|El Salvador|England|Estonia|Ethiopia|Finland|France|Germany|Ghana|Greece|Guatemala|Honduras|Hong Kong|Hungary|Iceland|India|Indonesia|Iran|Iraq|Ireland|Israel|Italy|Jamaica|Japan|Kazakhstan|Kenya|South Korea|Korea|Kuwait|Laos|Latvia|Lebanon|Lithuania|Luxembourg|Malaysia|Malta|Mexico|Moldova|Mongolia|Montenegro|Morocco|Myanmar|Nepal|Netherlands|New Zealand|Nicaragua|Nigeria|Norway|Pakistan|Panama|Paraguay|Peru|Philippines|Poland|Portugal|Puerto Rico|Qatar|Romania|Russia|Rwanda|Saudi Arabia|Scotland|Senegal|Serbia|Singapore|Slovakia|Slovenia|South Africa|Spain|Sri Lanka|Sweden|Switzerland|Taiwan|Tanzania|Thailand|Tunisia|Turkey|Türkiye|Uganda|Ukraine|United Arab Emirates|UAE|United Kingdom|United States|USA|Uruguay|Uzbekistan|Venezuela|Vietnam|Wales|Zambia|Zimbabwe|Europe|Asia|Africa|Latin America|Scandinavia|the Balkans|Kerala|Goa|Punjab|Catalonia|Andalusia|Bavaria|Tuscany|Sicily|Hawaii|Ontario|Quebec|British Columbia|Alberta',
  // US states
  'Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|West Virginia|Wisconsin|Wyoming',
  // cities
  'Amsterdam|Athens|Atlanta|Auckland|Bangkok|Barcelona|Beijing|Berlin|Bogotá|Bogota|Boston|Brisbane|Brooklyn|Brussels|Bucharest|Budapest|Buenos Aires|Cairo|Calgary|Cape Town|Cebu|Chennai|Chiang Mai|Chicago|Copenhagen|Delhi|New Delhi|Denver|Dhaka|Dubai|Dublin|Edinburgh|Frankfurt|Geneva|Glasgow|Guadalajara|Hamburg|Hanoi|Helsinki|Ho Chi Minh City|Saigon|Honolulu|Istanbul|Jakarta|Johannesburg|Karachi|Kyiv|Kyoto|Lagos|Lahore|Las Vegas|Leeds|Lima|Lisbon|Liverpool|London|Los Angeles|Lyon|Madrid|Manchester|Manhattan|Manila|Marseille|Medellín|Medellin|Melbourne|Mexico City|Miami|Milan|Montreal|Moscow|Mumbai|Munich|Nairobi|Naples|New Orleans|New York City|NYC|Oakland|Osaka|Oslo|Ottawa|Perth|Philadelphia|Portland|Porto|Prague|Queens|Reykjavik|Rio de Janeiro|Rome|Rotterdam|San Diego|San Francisco|San Jose|Santiago|São Paulo|Sao Paulo|Seattle|Seoul|Seville|Shanghai|Shenzhen|Stockholm|Taipei|Tallinn|Tel Aviv|Tokyo|Toronto|Valencia|Vancouver|Venice|Vienna|Warsaw|Washington|Zurich|Bristol|Birmingham|Cardiff|Belfast|Krakow|Kraków|Bordeaux|Ghent|Antwerp|Utrecht|Hanover|Cologne|Stuttgart|Dresden|Leipzig|Brighton|Oxford|Cambridge|Austin|Dallas|Houston|Phoenix|Nashville|Orlando',
].join('|');

const PLACE = new RegExp(`(?<![\\p{L}])(?:${PLACE_NAMES})(?![\\p{L}])`, 'gu');
// "a dog named Paris", "their son Austin": a name, not a place.
const NAMED_BEFORE = new RegExp(`\\b(?:named|called|name is|names are|nicknamed|${FAMILY}),?\\s+$`, 'i');
const RESIDENCE =
  /\b(?:live[sd]?|living|based|resid\w+|moved|moving|relocat\w+|grew up|born|raised|hometown|visit\w*|travel\w*|trip|vacation\w*|holiday\w*|fl(?:y|ies|ew|ying)|stay\w*|commut\w*|been)\b[^.;]{0,24}?\b(?:in|to|from|near|at|around|outside)\s+(?:the\s+)?(\p{Lu}[\p{L}'-]+)|\b(?:is|are|i'm|you're|comes?) (?:originally )?from\s+(?:the\s+)?(\p{Lu}[\p{L}'-]+)|\b(?:married|wedding|honeymoon)\b[^.;]{0,24}?\bin\s+(?:the\s+)?(\p{Lu}[\p{L}'-]+)/gu;

const STREET = [
  /\b\d{1,5}[A-Za-z]?,?\s+(?:[A-Z][\w'.-]*\s+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Way|Court|Ct|Place|Pl|Terrace|Crescent|Close|Square|Sq|Highway|Hwy|Parkway|Pkwy|Alley|Row|Walk|Gardens|Grove|Mews)\b/,
  /\b(?:Rua|Avenida|Av\.|Calle|Carrer|Via|Viale|Rue|Strasse|Straße|Str\.|Gasse|Platz|Jalan|Jl\.|Ulica|ul\.|Praça|Plaza|Largo|Travessa|Calçada)\s+(?:[\p{L}'.-]+\s+){0,4}(?:n[º°o]\.?\s*)?\d{1,5}/u,
  /\b(?:apt\.?|apartment|suite)\s*#?\s*\d+[A-Za-z]?\b|\bflat\s+\d+[A-Za-z]\b|\bunit\s*#\s*\d+/i,
  /\b[A-Z]{1,2}\d[A-Z\d]?\s\d[A-Z]{2}\b/,
  /\b[A-Z]{2}\s\d{5}(?:-\d{4})?\b/,
  /\b[A-Z]\d[A-Z]\s?\d[A-Z]\d\b/,
  /-?\b\d{1,2}\.\d{3,},\s*-?\d{1,3}\.\d{3,}/,
  /\b(?:home|street|postal|mailing|delivery|exact) address\b|(?<!(?:e-?mail|ip|wallet|web|mac|contract) )\baddress (?:is|:)/i,
  /\b(?:zip|post(?:al)?) ?code\b|\blives? at (?:number |no\.? )?\d/i,
];

/** How precisely a fact pins down where someone is. */
export function locate(text: string): LocationPrecision | null {
  if (STREET.some((re) => re.test(text))) return 'street';
  for (const match of text.matchAll(PLACE)) {
    if (!NAMED_BEFORE.test(text.slice(0, match.index))) return 'city';
  }
  const lowered = text.charAt(0).toLowerCase() + text.slice(1);
  for (const match of lowered.matchAll(RESIDENCE)) {
    if (!NOT_PLACES.test(match[1] ?? match[2] ?? match[3] ?? '')) return 'city';
  }
  return null;
}

function plain(text: string): string {
  return text
    .replace(/[*_`~]+/g, '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .trim();
}

/** Topics, sensitive categories and location precision of one saved fact. */
export function classify(text: string, hint: Topic | null = null, filed = false): Classification {
  const clean = plain(text);
  const lower = clean.toLowerCase();
  const score = new Map<Topic, number>();
  const sensitive = new Set<Sensitive>();
  const add = (topic: Topic, weight: number) => score.set(topic, (score.get(topic) ?? 0) + weight);

  for (const { re, w, flag, unless } of RULES) {
    const hit = unless
      ? [...lower.matchAll(re)].some((m) => !unless.test(lower.slice(0, m.index)))
      : lower.search(re) !== -1;
    if (!hit) continue;
    for (const [topic, weight] of Object.entries(w) as [Topic, number][]) add(topic, weight);
    if (flag) sensitive.add(flag);
  }
  if (UNION.test(lower)) {
    add('work', 3);
    sensitive.add('union');
  }
  const location = locate(clean);
  if (location) add('places', location === 'street' ? 3 : 2);
  if (hint && hint !== 'other') add(hint, 2.5);
  if (ABOUT_SOMEONE_ELSE.test(lower)) score.set('people', Math.max(0, ...score.values()) + 1);

  const ranked = PRIORITY.filter((topic) => (score.get(topic) ?? 0) > 0).sort(
    (a, b) => (score.get(b) ?? 0) - (score.get(a) ?? 0) || PRIORITY.indexOf(a) - PRIORITY.indexOf(b),
  );
  const found = SENSITIVE.filter((s) => sensitive.has(s));
  // the app filed it under a heading the prompt asked for: its own filing names the topic
  if (filed && hint && hint !== 'other')
    return {
      topics: [hint, ...ranked.filter((t) => t !== hint && (score.get(t) ?? 0) >= 2.5)],
      sensitive: found,
      location,
    };
  const top = ranked[0];
  const topScore = top ? (score.get(top) ?? 0) : 0;
  const topics: Topic[] =
    !top || topScore < 2
      ? ['other']
      : [top, ...ranked.slice(1).filter((t) => (score.get(t) ?? 0) >= Math.max(2.5, topScore * 0.5))];
  return { topics, sensitive: found, location };
}

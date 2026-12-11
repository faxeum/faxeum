// Ten changes worth knowing, picked from what Open Terms Archive recorded between 29 Sep and 10 Dec 2026.
// Headlines are ours. Every quote is the vendor's, word for word, and was checked against the two
// versions on either side of the change. The first one leads the page.

export interface Notable {
  app: string;
  document: string;
  /** When Open Terms Archive recorded the new version. */
  date: string;
  commit: string;
  headline: string;
  note?: string;
  /** For the lead: a few words of ours, then the words it changed, as they appear in the quotes. */
  lead?: { says: string; from: string; to: string };
  before: string[];
  after: string[];
}

export const NOTABLE: Notable[] = [
  {
    app: 'gemini',
    document: 'Privacy Policy',
    date: '2026-11-16T23:32:10Z',
    commit: '43ee520712ae92237cdcf77e89954666c094998c',
    headline: 'Chats kept with History off: 72 hours became about two months',
    lead: { says: 'Gemini keeps your chats with History off for', from: '72 hours', to: 'around two months' },
    before: [
      'Temporary chats and chats you have when Keep Activity is off are retained with your account for 72 hours and used to:',
      'Future chats are still saved for 72 hours so Gemini can respond to you, process your feedback, and protect Google, its users, and the public.',
    ],
    after: [
      'Temporary chats and chats you have when your History setting is off are retained with your account for around two months and used to:',
      'Future chats will still be saved for around 2 months and used to respond to you, process your feedback, and protect Google, its users, and the public, with help from human reviewers.',
    ],
  },
  {
    app: 'gemini',
    document: 'Privacy Policy',
    date: '2026-12-10T23:32:16Z',
    commit: '732cbdcfdf315fefaa65a98c1a70ef3464ddca18',
    headline: 'Government requests for your data: “we frequently push back” is gone',
    note: 'The new text links to Google’s page on government requests, which still says it reviews each request and tries to narrow one that asks for too much.',
    before: [
      'As with other technology and communications companies, Google regularly receives requests from governments and courts around the world to disclose user data. Respect for the privacy and security of data that you store with Google underpins our approach to complying with these legal requests. Our legal team reviews each and every request, regardless of type, and we frequently push back when a request appears to be overly broad or doesn’t follow the correct process. Find out more in our Transparency Report.',
    ],
    after: [
      'Like other technology and communications companies, Google regularly receives requests from governments and courts around the world to disclose user data. Respect for the privacy and security of data that you store with Google underpins our approach to complying with these legal requests. For more information about how Google responds to such requests, see our data disclosure policies.',
    ],
  },
  {
    app: 'claude',
    document: 'Privacy Policy',
    date: '2026-12-10T23:31:51Z',
    commit: '2ffd3bd84f75cee4ff9d3ae244c0af83ba53e6c2',
    headline: 'Opted out? If your account is flagged, your chats can still be used to improve its models',
    before: [
      "Even if you opt-out, we will use Inputs and Outputs for model improvement when: (i) your conversations are flagged for safety review to improve our ability to detect harmful content, enforce our policies, or advance AI safety research, or (ii) you've explicitly reported the materials to us (for example via our feedback mechanisms).",
    ],
    after: [
      "Even if you opt-out, we will use Inputs and Outputs for model improvement when: (i) your conversations or account are flagged for safety review to improve our ability to detect harmful content, enforce our policies, or advance AI safety research, or (ii) you've explicitly reported the materials to us (for example via our feedback mechanisms). We may use automated systems, including AI models, to review activity across your conversations and account for potential harm.",
    ],
  },
  {
    app: 'gemini',
    document: 'Privacy Policy',
    date: '2026-11-29T11:31:53Z',
    commit: '777e3ea60d9bb34d53e21edd6af162741af336d8',
    headline: 'The training setting no longer says “future” chats',
    note: 'Under the heading “If this setting is on:”.',
    before: [
      'If this setting is on: Google uses the content of your future chats to train generative AI models.',
    ],
    after: ['If this setting is on: Google uses the content of your chats to train generative AI models.'],
  },
  {
    app: 'gemini',
    document: 'Privacy Policy',
    date: '2026-11-24T23:32:01Z',
    commit: '38f2536f25d77220fb12801d2954745de8f19d1f',
    headline: 'The no-ads line gains “By default”, and chats may soon be used for ads',
    before: [
      'Your Gemini Apps chats are not being used to show you ads. If this changes, we will clearly communicate it to you.',
    ],
    after: [
      'By default, your Gemini Apps chats are not being used to show you ads. If this changes, we will clearly communicate it to you.',
      '(Coming soon) Eligible users can connect Gemini chats as a Google content app when using Personal Intelligence in AI Mode.',
      'This means Gemini chats data may also be used to show you ads, which may be personalized depending on your settings.',
    ],
  },
  {
    app: 'perplexity',
    document: 'Terms of Service',
    date: '2026-11-24T11:34:09Z',
    commit: '132fbf6b0f992d58fe2799488878f8121f615453',
    headline: 'From 1 Jan 2027, the minimum age rises from 13 to 18',
    note: 'The new terms are marked “Effective: January 1, 2027”.',
    before: [
      'You must be 13 years of age or older to use the Services. Minors under the age of majority in their jurisdiction but that are at least 13 years of age are only permitted to use the Services if the minor’s parent or guardian accepts these Terms on the minor’s behalf prior to use of the Services.',
    ],
    after: [
      'You must be at least 18 years old and legally an adult under the laws where you live to use the Services.',
    ],
  },
  {
    app: 'gemini',
    document: 'Privacy Policy',
    date: '2026-10-28T23:32:07Z',
    commit: 'b88fd6d552a0bd840ac99c17eeb50c5768a296c3',
    headline: 'Share your avatar and you lose control of what others make with it',
    before: [],
    after: [
      'Once you share your avatar with another Google user, they will be able to create AI content featuring your likeness and/or voice, and you will not have control over what they generate using your avatar.',
      'But any content they have already created will not be deleted.',
    ],
  },
  {
    app: 'perplexity',
    document: 'Privacy Policy',
    date: '2026-10-20T10:34:28Z',
    commit: '803221e738db547ebb9a92c5f6d058178a0bd3fb',
    headline: 'The line about not sending prompts to advertisers is gone',
    note: 'It sat in the notice’s update banner. The new version has no such statement anywhere, and its Data Privacy Framework section is gone too.',
    before: [
      'We also clarified that we do not sell your personal data or send your queries, prompts, or conversation content to advertisers.',
      'We comply with the EU-U.S. Data Privacy Framework and the UK Extension to the EU-U.S. DPF as set forth by the U.S. Department of Commerce …',
    ],
    after: [],
  },
  {
    app: 'grok',
    document: 'Privacy Policy',
    date: '2026-10-11T22:32:05Z',
    commit: '92610761dd77a20c7254437ee1d786ea775e0ce8',
    headline: 'No longer asks you to keep personal information out of prompts',
    before: [
      'We ask that you do NOT include personal information in your prompts and inputs into our Service; however, we cannot control what you provide to us.',
    ],
    after: [
      'We cannot control what you provide us. You are responsible for all actions, including providing payment information and other actions, as if you had taken them yourself.',
    ],
  },
  {
    app: 'chatgpt',
    document: 'Terms of Service',
    date: '2026-09-29T22:30:01Z',
    commit: '922130909e6ccd0bb01e0552e3d0a645b6f9256f',
    headline:
      'New terms: you answer for what its dots features do, and Sign in with ChatGPT can share your usage',
    before: [],
    after: [
      'You decide how to use dots and related agentic features, including what access, authority, and instructions you give them. You are responsible for actions they take and content they share on your behalf.',
      'If you are a user connecting your account to a service using SIWC, you agree to share information necessary to authenticate you (including name, email, and/or profile photo) and, where relevant, your ChatGPT usage.',
    ],
  },
];

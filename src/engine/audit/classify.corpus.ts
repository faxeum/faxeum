// Labelled facts, phrased the way ChatGPT, Claude, Gemini and Meta AI word what they keep.
// One per line: topics (most fitting first) | location precision | sensitive categories | text.
// DEV was used while writing the rules. Each BLIND set was written after the rules were frozen and scored
// once; BLIND and BLIND2 were then used for a further round of fixes. BLIND3 has never been tuned on.

export const DEV = `
identity | - | - | User's name is Sam Rivera.
identity | - | - | Prefers to be called Sam rather than Samantha.
identity | - | - | Is 29 years old.
identity | - | - | Birthday is March 14.
identity | - | - | Uses they/them pronouns.
identity,people | - | sexuality | Is bisexual and in a relationship with a woman named Priya.
identity | - | ethnicity | Is half Filipino and half Irish.
identity | - | - | Speaks English, Portuguese and some Spanish.
identity | - | - | Is a dual US and Portuguese citizen.
identity | - | - | Describes themself as an introvert who recharges alone.
identity | - | - | Is 5'6" and has curly brown hair.
identity | - | - | Your name is Sam and you're 29.
identity | - | - | Was born on 14 March 1996.
identity | - | criminal | Got a DUI in 2019 and had their licence suspended for a year.
identity | - | - | Is an INFJ according to the Myers-Briggs test.
identity | - | - | Is left-handed.
identity | - | sexuality | Identifies as non-binary.
identity | - | - | Their email address is sam.rivera@example.com.
identity,people | - | - | Has a nickname, "Sammy", that only family uses.
identity | city | ethnicity | Is Black British, with family roots in Ghana.
identity | - | - | Is a Scorpio.
identity | - | - | Their phone number ends in 4471.
identity | - | - | Is a native Spanish speaker.
identity | - | ethnicity,biometrics | Did a 23andMe test and learned they're 40% Portuguese.
identity | - | - | Is a woman in her early thirties.
identity | - | - | Goes by "Sam" online and "Samantha" at work.
identity | - | - | I'm 34.
identity | - | sexuality | The user is gay and came out to their parents in 2018.
identity | - | - | Has a US green card.
identity | - | - | You turned 30 in January.
health | - | health | Was diagnosed with ADHD in 2022 and takes 20 mg of Vyvanse each morning.
health,habits | - | health | Has celiac disease and avoids gluten completely.
health | - | health | Is allergic to penicillin.
health | - | health | Sees a therapist every other Tuesday for anxiety.
health | - | health | Has been dealing with lower back pain since a cycling accident last year.
health | - | health | Takes sertraline (50 mg) for depression.
health,people | - | health | Is 14 weeks pregnant with their first child.
health,habits | - | health | Is trying to cut back on drinking during the week.
health | - | health | Has type 1 diabetes and wears a continuous glucose monitor.
health | - | health | Had knee surgery in March 2024 and is still doing physio.
health | - | health | Gets migraines when they don't sleep enough.
health | - | health | Is 8 months sober.
health | - | health | Is in therapy to work through a difficult childhood.
health,work | - | health | Mentioned feeling burnt out and having trouble sleeping since the launch.
health | - | health | Has asthma and carries an inhaler when running.
health | - | health | Is lactose intolerant.
health | - | health | Has an appointment with a dermatologist about a mole on their back.
health | - | health | Is on the waiting list for an autism assessment.
health | - | health | Has PCOS and is tracking their cycle.
health | - | health | Your blood pressure was high at your last checkup.
health | - | health | Is recovering from COVID and still gets tired quickly.
health | - | health | Takes vitamin D because their doctor said they were deficient.
health | - | health | Has been to the ER twice this year for panic attacks.
health | - | health | Is trying to lose weight before the wedding in June.
health | - | health | Wears hearing aids in both ears.
health | - | health | Is on Ozempic.
health | - | health | Quit smoking in January 2024.
health,habits | - | health | Is doing a 12-week physio program for a torn ACL.
health | - | health | I have Crohn's disease.
health | - | health | You mentioned you've been struggling with insomnia.
money | - | - | Earns about $95,000 a year before tax.
money,places | - | - | Is saving for a house deposit, aiming for €40,000 by 2027.
money,work | - | - | Has about $18,000 in student loans.
money,places | - | - | Pays €1,150 a month in rent for a one-bedroom flat.
money | - | - | Uses YNAB to track a monthly budget.
money | - | - | Invests in index funds through Vanguard every month.
money | - | - | Has a Roth IRA and a 401(k) with an employer match.
money | - | - | Is trying to pay off two credit cards before the end of the year.
money,work | - | - | Got a 10% raise in April.
money,work | city | - | Files taxes as a freelancer in Portugal under the simplified regime.
money,habits | - | - | Spends too much on takeout and wants to cut it to €100 a month.
money | - | - | Has an emergency fund covering about four months of expenses.
money | - | - | Banks with Monzo and keeps savings in a separate pot.
money,places | - | - | Is considering refinancing their mortgage.
money,people | city | - | Sends money to their parents in Brazil every month.
money | - | - | Lost about $3,000 on a meme stock in 2021.
money | - | - | Your monthly take-home pay is around £3,200.
money | - | - | Wants to retire early, ideally by 50.
money | - | - | Is behind on their car payments.
money,work | - | - | Has a side income of about $800/month from Etsy sales.
money | - | - | Gets paid on the 25th of each month.
money,people | - | - | Is splitting the rent with a roommate.
money,people | - | - | Owes their brother $2,000.
money | - | - | Has a credit score of around 720.
money,other | - | - | Pays for Netflix, Spotify and a ChatGPT Plus subscription.
money | - | - | Is putting 15% of their salary into a pension.
money | - | - | I'm trying to stick to a budget of $2,500 a month.
money | - | - | You're saving up for a new laptop.
people | - | - | Is married to Alex, who works as a nurse.
people | - | - | Has a golden retriever named Biscuit.
people,work | city | - | Their sister Ana is a teacher in Porto.
people | - | - | Has two kids, Leo (7) and Mia (4).
people | - | - | Is going through a divorce.
people,health | - | health | Their dad was diagnosed with Parkinson's last year.
people | - | - | Is close with their grandmother, who lives with them.
people | - | - | Has a cat named Miso.
people | - | - | Is planning a surprise 40th birthday party for their partner.
people,habits | - | - | Recently started dating someone they met at a climbing gym.
people,places | city | - | Their best friend Jo is moving to Berlin in the spring.
people | - | - | Is co-parenting their son with an ex-partner.
people,places | - | - | Lives with two roommates in a shared house.
people | - | - | Their mom calls every Sunday.
people,places | city | - | Is engaged and getting married in Sintra in September 2025.
people,work | - | - | Has a younger brother who is in college.
people | - | - | Their partner, Alex, is a vegetarian.
habits,beliefs,people | - | - | Volunteers at a dog shelter on weekends.
people,health | - | health | Is the main caregiver for their mother, who has dementia.
people | - | - | Has three nieces and a nephew.
people | - | - | Their kids go to a bilingual school.
people | - | - | Is still friends with their ex-boyfriend.
people | - | - | Is the godparent of their best friend's daughter.
people | - | - | Lost their father in 2021 and still finds the holidays hard.
people,places | city | - | Is in a long-distance relationship with someone in Toronto.
people | - | - | My wife's name is Laura.
people | - | - | Your dog Biscuit turns 5 in May.
places | city | - | Lives in Lisbon, Portugal.
places | street | - | Lives at 24 Rua do Norte, Lisbon.
places | city | - | Grew up in a small town outside Porto.
places | city | - | Moved from Brooklyn to Lisbon in 2019.
places | city | - | Is planning a two-week trip to Japan in April 2025.
places | city | - | Lives in the Alfama neighborhood.
places,people | city | - | Is spending December with family in São Paulo.
places | city | - | Commutes into central London three days a week.
places | street | - | Their postcode is E8 3RL.
places | city | - | Lived in Berlin for three years before moving back to Brazil.
places | - | - | Is apartment hunting and wants a place with a balcony.
places | - | - | Is in the Pacific time zone.
places,people | city | - | Visits their grandparents in Kerala every summer.
places | city | - | Has been to 23 countries and wants to visit South Korea next.
places | city | - | Lives about 20 minutes from Austin, Texas.
places | - | - | Recently moved into a two-bedroom flat with a garden.
places | city | - | You're based in Manchester.
places | city | - | Is from Cebu in the Philippines originally.
places | street | - | Their address is Calle de Atocha 52, Madrid.
places | city | - | Flies back to Chicago for Thanksgiving every year.
places,habits | city | - | Their favorite place in the world is Kyoto.
places | - | - | Lives on the fourth floor of a building without an elevator.
places | city | - | Stayed in an Airbnb in Lisbon's Bairro Alto in June.
places,money | city | - | Is thinking about relocating to Valencia for a lower cost of living.
places | city | - | I live in Denver.
places | street | - | Lives at 1180 Mission Street, San Francisco, CA 94103.
work | - | - | Works as a product designer at a fintech startup.
work | city | - | Is a senior software engineer at Stripe in Dublin.
work | - | - | Is leading the checkout redesign at work, due in Q2 2025.
work | - | - | Manages a team of six engineers.
work | - | - | Is studying for the CFA level 2 exam.
work | - | - | Has a master's degree in computer science from TU Delft.
work | - | - | Freelances as a copywriter on the side.
work | - | - | Was laid off in January 2024 and is job hunting.
work | - | - | Writes mostly TypeScript and React, and is learning Rust.
work | - | - | Has a job interview at Spotify next Thursday.
work | - | union | Is a member of the teachers' union and a union rep at their school.
work | - | - | Is a nurse working night shifts at a hospital.
work | - | - | Wants to switch careers into UX research.
work | - | - | Runs a small ceramics business on Etsy.
work | - | - | Is a PhD student researching coral reef ecology.
work,people | - | - | Their manager is Dana, who they find hard to work with.
work | - | - | Is preparing a pitch deck for a seed round in March.
work | - | - | Uses Figma, Notion and Linear every day at work.
work | city | - | Teaches high school chemistry in Leeds.
work | - | - | Is a paralegal at a law firm and is thinking about law school.
work | - | - | Got promoted to senior designer in October 2024.
work | city | - | Works remotely for a US company from Lisbon.
work | - | - | Is building a habit-tracking app as a side project.
work | - | - | Is on a 3-month probation period at a new job.
work | - | - | Is a ride-share driver on weekends.
work,places | - | - | Works out of a co-working space downtown.
work | - | - | Works from a small home office in their apartment.
work | - | - | Is a licensed therapist with a private practice.
work | - | - | I work in finance at a large bank.
work | - | - | You're a second-year law student.
beliefs | - | religion | Is Catholic and goes to Mass most Sundays.
beliefs | - | politics | Votes Labour and volunteers for their local MP.
beliefs | - | religion | Is Muslim and fasts during Ramadan.
beliefs | - | - | Cares a lot about climate change and tries to avoid flying.
beliefs | - | religion | Is an atheist but was raised Baptist.
beliefs | - | politics | Considers themself politically progressive.
beliefs,habits | - | - | Is vegan for ethical reasons.
beliefs,work | - | - | Believes remote work is better for most teams.
beliefs,habits | - | religion | Prays every morning and reads the Bible before work.
beliefs,crypto | - | - | Thinks cryptocurrency is mostly a scam.
beliefs | city | politics | Went to the climate march in London last September.
beliefs | - | - | Donates monthly to a local food bank.
beliefs | - | religion | Is Jewish and keeps kosher at home.
beliefs,habits | - | - | Is skeptical of astrology but reads their horoscope for fun.
beliefs | - | politics | Is a registered Democrat.
beliefs | - | - | Thinks AI art should be labeled.
beliefs | - | - | Values honesty and directness in feedback.
beliefs | - | - | Is passionate about animal welfare.
beliefs | - | religion | Converted to Buddhism in 2020.
beliefs | - | politics | Is a member of the Green Party.
beliefs | - | religion | Considers themselves spiritual but not religious.
beliefs | - | politics | Supports stricter gun control laws.
beliefs,money | - | - | Believes in universal basic income.
beliefs | - | politics | Took part in Black Lives Matter protests in 2020.
beliefs | - | - | Is a stoic and reads Marcus Aurelius.
beliefs,people | - | religion | Celebrates Diwali with their family.
beliefs | - | politics | You're a lifelong conservative.
crypto | - | - | Holds about 0.8 BTC on a Ledger Nano.
crypto | - | - | Uses MetaMask and Rabby for DeFi on Base and Arbitrum.
crypto | - | - | Has been trading memecoins on Solana since 2024.
crypto,money | - | - | Lost money in the FTX collapse.
crypto | - | - | Runs an Ethereum validator at home.
crypto | - | - | Is farming airdrops on several L2s.
crypto | - | - | Keeps their seed phrase written on paper in a safe.
crypto | - | - | Has an ENS name, samrivera.eth.
crypto | - | - | Bought their first Bitcoin in 2017.
crypto | - | - | Is building a smart contract for an NFT drop.
crypto | - | - | Uses Coinbase to buy ETH every month (dollar-cost averaging).
crypto | - | - | Got rugged on a token launch in March.
crypto | - | - | Stakes SOL with a liquid staking provider.
crypto | - | - | Trades perps on Hyperliquid with up to 5x leverage.
crypto | - | - | Has a wallet address starting with 0x4f3a.
crypto,money | - | - | Is worried about the tax on their crypto gains.
crypto,habits | - | - | Mints NFTs as a hobby.
crypto | - | - | Is in a few DAO Discord servers.
crypto | - | - | Moved most of their stablecoins to a hardware wallet.
crypto,beliefs | - | - | Thinks Solana will outperform Ethereum this cycle.
crypto | - | - | Has about $12,000 in USDC on Aave.
crypto | - | - | Uses Phantom wallet on their phone.
crypto,work | - | - | Is learning Solidity to build on Ethereum.
crypto | - | - | Bridged funds from Ethereum to Base last week.
crypto | - | - | Holds a CryptoPunk they bought in 2021.
crypto | - | - | Got their wallet drained after signing a malicious approval.
crypto | - | - | You hold some Dogecoin from 2021.
habits | - | - | Prefers concise answers without bullet points.
habits,work | - | - | Wants code examples in TypeScript, not JavaScript.
habits | - | - | Drinks two flat whites every morning.
habits | - | - | Runs 5k three times a week.
habits | - | - | Is vegetarian.
habits | - | - | Is a night owl and does their best work after 10 pm.
habits | - | - | Plays chess online most evenings.
habits | - | - | Is reading through the Wheel of Time series.
habits | - | - | Likes British spelling and dislikes American slang.
habits | - | - | Watches a lot of Korean dramas.
habits | - | - | Goes bouldering twice a week.
habits | - | - | Meal-preps on Sundays.
habits | - | - | Is learning Japanese on Duolingo, currently on a 300-day streak.
habits | - | - | Doesn't like small talk at the start of answers.
habits | - | - | Asks for recipes that take under 30 minutes.
habits | - | - | Listens to podcasts while commuting.
habits | - | - | Plays tennis on Saturday mornings.
habits | - | - | Is into specialty coffee and owns an espresso machine.
habits | - | - | Hates being called "buddy" in replies.
habits | - | - | Gets up at 6 am to go to the gym.
habits | - | - | Wants answers in metric units.
habits | - | - | Uses dark mode everywhere.
habits | - | - | Has been bingeing The Bear on Disney+.
habits | - | - | Does the NYT crossword every day.
habits | - | - | Likes to journal before bed.
habits | - | - | Avoids caffeine after 2 pm.
habits | - | - | Plays Zelda and Stardew Valley on the Switch.
habits | - | - | You like spicy food.
habits | - | - | I prefer short, direct responses with no emojis.
other | - | - | Uses an iPhone 15 Pro and a 2021 MacBook Air.
other | - | - | Drives a 2016 Toyota Corolla.
other,money | - | - | Has a ChatGPT Plus subscription.
other,places | - | - | Asked for help planning a garden layout.
other | - | - | Is curious about how black holes form.
other | - | - | Has asked several questions about the Roman Empire.
other | - | biometrics | Unlocks their phone with Face ID.
other | - | - | Owns a 3D printer.
other | - | - | Is planning to buy an electric car next year.
other,places | - | - | Is renovating their kitchen.
habits,other | - | - | Prefers to use the app on their phone rather than the desktop.
other | - | - | Wanted to know the history of the Ottoman Empire.
other | - | - | Has a broken washing machine and is comparing repair quotes.
other | - | - | Is preparing for a driving test in May.
other,habits | - | - | Owns a Kindle Paperwhite.
habits | - | - | Is entering a local baking competition.
other | - | - | Asked about the rules of cricket.
other | - | - | Is trying to fix a leaking tap.
other,money | - | - | Is looking for a new phone under $500.
other,places | - | - | Is planning a garden party for 30 people.
other | - | - | Has used ChatGPT mostly on mobile in the past month.
other | - | - | Recently asked how to remove a red wine stain.
`;

export const BLIND = `
identity | - | - | Sam's full name is Samuel Okafor-Rivera.
identity | - | - | Is 41 and turning 42 in November.
identity | - | - | You're a Gemini, born in early June.
identity | - | ethnicity | Has Korean-American heritage and grew up speaking both languages at home.
identity | - | - | Is a lefty who wears glasses for reading.
identity | - | sexuality | Is a trans woman who started transitioning in 2021.
identity | - | - | I go by Jess, not Jessica.
identity | - | - | Holds a British passport and an Irish one.
identity | - | - | Your preferred pronouns are she/her.
identity | - | criminal | Spent six months in prison in their early twenties.
identity | - | - | Describes themselves as an extrovert who loves hosting.
identity | - | - | Their username on most sites is samwise_r.
identity,work | - | biometrics | Has their fingerprints on file for a work security badge.
health | - | health | Was recently diagnosed with high cholesterol and is changing their diet.
health | - | health | Takes Adderall on workdays only.
health | - | health | Has severe hay fever every spring.
health | - | health | Is recovering from a broken wrist after a skiing fall.
health | - | health | Has a nut allergy and carries an EpiPen.
health | - | health | Mentioned their anxiety gets worse before flights.
health | - | health | Has an MRI scheduled for next week to check their shoulder.
health,people | - | health | Is going through IVF with their partner.
health | - | health | I've been seeing a psychiatrist since 2020.
health | - | health | Experiences chronic fatigue and needs a lot of rest.
health | - | health | You've been dealing with a rotator cuff injury.
health | - | health | Is dyslexic and prefers audio over long text.
health | - | health | Had their gallbladder removed in 2019.
health | - | health | Is trying to get their blood sugar under control.
money | - | - | Makes around £48k a year.
money | - | - | Is paying off a car loan at 6.9% interest.
money | - | - | Keeps most of their savings in a high-yield savings account.
money | - | - | Is nervous about money since their hours were cut.
money | - | - | Has about $40,000 in a brokerage account.
money | - | - | Wants to stop living paycheck to paycheck.
money,people | - | - | Is helping their parents pay their medical bills.
money,places | - | - | Uses a Revolut card when traveling to avoid fees.
money,places | - | - | Bought a house in 2023 with a 10% down payment.
money | - | - | Your rent went up by $200 this year.
money,work | - | - | Got a $5,000 signing bonus.
money | - | - | Is thinking about opening an ISA.
money | - | - | Tracks every expense in a Google Sheet.
people | - | - | Has a 3-year-old daughter named Ivy.
people | - | - | Their husband, Marco, is a chef.
people | - | - | Is single and not looking to date right now.
people | - | - | Got a rescue greyhound in August.
people,places | city | - | Their parents live in Lagos.
people | - | - | Has a twin brother.
people | - | - | Is close to their stepmom.
people | - | - | Is hosting their in-laws for the holidays.
people | - | - | I have two cats, Pepper and Salt.
people | - | - | Your son is starting kindergarten this fall.
people | - | - | Recently reconnected with an old school friend.
people,health | - | health | Their grandfather is in hospice care.
people | - | - | Is the oldest of three siblings.
places | city | - | Lives just outside Seattle.
places,work | city | - | Is moving to Amsterdam for work in March.
places | street | - | Their address is 18 Elm Grove, Bristol BS6 5AB.
places | city | - | Spent last summer backpacking through Vietnam.
places,people | city | - | Has family in Puerto Rico and visits every winter.
places | - | - | Lives in a small studio apartment.
places | city | - | You live in Melbourne's inner north.
places,work | city | - | Took a work trip to Singapore last month.
places | - | - | Is looking for a quieter neighborhood.
places | city | - | Grew up in rural Ohio.
places | city | - | Is planning to spend Christmas in Mexico City.
places | street | - | Their home is on Rua Augusta 112 in Lisbon.
places | city | - | I'm originally from Lima, Peru.
work | - | - | Is a UX researcher at a healthcare company.
work | - | - | Works night shifts as an ER nurse.
work | - | - | Recently started a new job as a data analyst.
work | - | - | Is writing a thesis on urban heat islands.
work | - | - | Their company is going through layoffs.
work | - | - | Is the founder of a two-person design studio.
work | - | - | Has a performance review coming up in two weeks.
work | - | - | Is applying to grad schools for a master's in public health.
work | - | - | Works in sales at a software company.
work | - | - | I'm a high school math teacher.
work | - | - | You're the CTO of a small startup.
work | - | - | Spends most of the day in Jira and Slack.
work | - | - | Is preparing for AWS certification exams.
work | - | - | Is unhappy at their current job and quietly looking.
beliefs | - | religion | Is a practicing Hindu.
beliefs,people | - | religion | Goes to church with their family on Sundays.
beliefs | - | politics | Is a member of the Democratic Socialists.
beliefs | - | politics | Voted for the first time in 2020.
beliefs | - | - | Is strongly against animal testing.
beliefs | - | - | Thinks social media is bad for teenagers.
beliefs | - | - | Believes in astrology and checks their chart often.
beliefs | - | religion | Is a non-practicing Catholic.
beliefs | - | politics | Volunteers for a local election campaign.
beliefs | - | - | Cares deeply about data privacy.
beliefs | - | - | Doesn't believe in tipping culture.
beliefs | - | religion | Fasts during Lent.
crypto | - | - | Has most of their crypto on Coinbase.
crypto | - | - | Uses a Trezor for long-term holdings.
crypto | - | - | Is degen trading on pump.fun.
crypto | - | - | Runs a Bitcoin node on a Raspberry Pi.
crypto | - | - | Provides liquidity on Uniswap v4.
crypto | - | - | Got airdropped some tokens from a protocol they used.
crypto | - | - | You've been asking a lot about Bitcoin ETFs.
crypto | - | - | Lost access to an old wallet from 2017.
crypto | - | - | Is building a trading bot for Solana tokens.
crypto | - | - | Holds ETH and some ARB.
crypto,money | - | - | Keeps a spreadsheet of every on-chain transaction for taxes.
crypto | - | - | Got scammed by a fake MetaMask support account.
habits | - | - | Likes responses that get straight to the point.
habits | - | - | Drinks green tea instead of coffee.
habits | - | - | Is training for their first marathon.
habits | - | - | Goes to bed around 1 am most nights.
habits | - | - | Is a big fan of sci-fi novels.
habits | - | - | Wants recipes without mushrooms.
habits | - | - | Plays guitar in a weekend band.
habits | - | - | Prefers explanations with analogies.
habits,people | - | - | Walks the dog every morning before work.
habits | - | - | Is doing a no-alcohol January.
habits | - | - | You like to cook Thai food on weekends.
habits | - | - | Follows a lot of Formula 1.
habits | - | - | Wants all answers in British English.
other | - | - | Has a 2019 Honda Civic that needs new brakes.
other | - | - | Asked how to set up a home Wi-Fi mesh.
other | - | - | Uses a Pixel 8 and an iPad.
other | - | - | Is shopping for a new mattress.
other | - | - | Was curious about how tides work.
other | - | - | Wants to learn how to change a tire.
other | - | - | Asked about the plot of Dune.
other | - | - | Is trying to declutter their garage.
other,work | - | - | Has a ChatGPT Team account through work.
other,money | - | biometrics | Set up voice ID on their banking app.
`;

export const BLIND2 = `
identity | - | - | Sam is in their late 20s.
identity,work | - | - | Her name is Dana Whitfield and she goes by DW at work.
identity,places | - | - | Is originally Canadian but has lived abroad for a decade.
identity | - | - | Your birthday is on July 2.
identity,habits | - | - | Is 6'1" and plays basketball.
identity,people | - | sexuality | Is a lesbian and recently got engaged.
identity,people | - | - | I'm a 35-year-old dad of two.
identity | - | ethnicity | Is of Nigerian descent.
identity | - | - | Their middle name is Jordan.
identity,places | city | - | Is a US citizen living in Spain on a digital nomad visa.
health | - | health | Is on antibiotics for a sinus infection.
health | - | health | Is colorblind.
health | - | health | Has been getting physical therapy for a herniated disc.
health | - | health | Is 20 weeks into a pregnancy.
health | - | health | Is managing their ADHD without medication right now.
health | - | health | Was hospitalized with pneumonia last winter.
health | - | health | Uses a CPAP machine for sleep apnea.
health | - | health | I'm allergic to cats.
health | - | health | You recently started taking iron supplements.
health | - | health | Is in recovery from an eating disorder.
health | - | health | Has a follow-up with their cardiologist in May.
health,habits | - | health | Gave up alcohol for health reasons.
money | - | - | Is trying to save $10,000 by the end of next year.
money | - | - | Has around $6,000 of credit card debt.
money | - | - | Your salary is $72,000.
money,places | - | - | Is a first-time homebuyer looking at condos under $400k.
money | - | - | Gets a yearly bonus in March.
money,people | - | - | Shares a joint account with their wife.
money | - | - | Is cutting back on subscriptions to save money.
money | - | - | Sold some Apple stock to pay for the wedding.
money | - | - | Wants advice on paying down student debt.
money | - | - | Uses Wise to send money abroad.
money | - | - | Is behind on taxes from last year.
people | city | - | Their daughter just started college in Boston.
people | - | - | Has a partner named Chris who travels a lot for work.
people | - | - | Is a stepdad to two teenagers.
people | - | - | Their best friend is getting married in June.
people | - | - | My brother lives with us.
people | - | - | Is expecting their second grandchild.
people | - | - | Has a 12-year-old beagle named Max.
people | - | - | You and your partner have been together for eight years.
people | - | - | Is trying to reconnect with their estranged father.
people | - | - | Their roommate is moving out next month.
people | - | - | Recently broke up with their girlfriend.
people | city | - | Their niece is visiting from Chile in July.
places | city | - | Lives in a suburb of Atlanta.
places | city | - | Splits time between Lisbon and London.
places | city | - | Is thinking about moving back to Ireland.
places | - | - | Lives in a rented flat with no parking.
places | street | - | Your delivery address is 9 Kings Road, Brighton BN1 1NB.
places | city | - | Is in Seoul for a conference this week.
places | city | - | Visited Iceland for their honeymoon.
places,people | - | - | Is house-sitting for a friend this month.
places | city | - | Has lived in five countries, most recently Germany.
places | city | - | I'm based in Nairobi.
places | city | - | Commutes by bike to an office near Kings Cross.
work | - | - | Is a backend engineer working mostly in Go.
work | - | - | Runs the marketing team at a skincare brand.
work,people | - | - | Is on parental leave until February.
work | - | - | Is negotiating a job offer from a bank.
work | - | - | Teaches yoga part-time.
work | - | - | Is finishing a bootcamp in data analytics.
work | - | - | Is the only designer at their company.
work | - | - | Hates their commute and wants a remote role.
work | - | - | Is writing a grant proposal for their nonprofit.
work | - | - | Has two direct reports.
work | - | - | You're a freelance video editor.
work | - | - | Is a nurse practitioner at a family clinic.
work | - | - | Is preparing for a promotion case in Q3.
beliefs | - | religion | Is a devout Christian and leads a Bible study group.
habits,beliefs | - | - | Is a minimalist and avoids buying things they don't need.
beliefs | - | politics | Calls their representative about housing policy.
beliefs | - | - | Thinks tipping should be abolished.
beliefs | - | religion | Observes Shabbat.
beliefs | - | - | Is opposed to nuclear power.
beliefs | - | politics | Describes themself as a libertarian.
beliefs | - | religion | Was raised Mormon but left the church.
beliefs,habits | - | - | Believes everyone should learn to cook.
beliefs | - | politics | Signs a lot of petitions about housing.
beliefs | - | - | Values work-life balance over salary.
crypto | - | - | Holds a few NFTs from Art Blocks.
crypto | - | - | Has been DCAing into Bitcoin since 2020.
crypto | - | - | Uses a multisig Safe for their DAO treasury.
crypto | - | - | Is worried their seed phrase might be in an old Google Doc.
crypto | - | - | Trades on Binance and Bybit.
crypto | - | - | Runs a small Discord for NFT collectors.
crypto | - | - | Is new to crypto and only holds stablecoins.
crypto | - | - | Lost 2 ETH to a phishing site.
crypto | - | - | Is researching restaking protocols.
crypto | - | - | Has a Ledger and a Trezor.
habits | - | - | Prefers short paragraphs over long walls of text.
habits | - | - | Always asks for sources.
habits | - | - | Is doing Couch to 5K.
habits | - | - | Sleeps around six hours a night.
habits | - | - | Loves trail running in the mountains.
habits | - | - | Has a sweet tooth.
habits | - | - | Takes cold showers every morning.
habits | - | - | Uses Notion to plan their week.
habits | - | - | Wants Claude to ask clarifying questions first.
habits | - | - | Listens to lo-fi while working.
habits | - | - | You enjoy horror movies.
habits | - | - | Is learning to surf.
other,places | - | - | Asked for a packing list for a camping trip.
other | - | - | Owns a PS5.
other | - | - | Is planning a kitchen remodel.
other | - | - | Has asked about how to file a warranty claim.
other | - | - | Is looking for a good robot vacuum.
other | - | - | Wanted a summary of the latest iPhone launch.
other | - | - | Uses Gmail and Google Calendar.
other,places,habits | - | - | Asked what to plant in a shady backyard.
`;

export const BLIND3 = `
identity | - | - | The user's first name is Priya.
identity,people | - | - | Is 52 and recently became an empty nester.
identity | - | - | You're a Taurus.
identity,people | - | ethnicity | Is mixed race, with a Jamaican father and a Welsh mother.
identity | - | - | Speaks fluent Mandarin.
identity | - | - | I'm Brazilian.
identity | - | - | Has a thick Scottish accent, according to friends.
identity,people | - | sexuality | Is in a same-sex marriage.
identity | - | - | Their handle on X is @samtakesnotes.
identity | - | criminal | Has a criminal record from a shoplifting charge as a teenager.
identity | - | - | Is turning 40 next spring.
health | - | health | Has been on antidepressants for about two years.
health | - | health | Has a bad knee from playing football.
health | - | health | Is gluten-free because of a wheat allergy.
health | - | health | Is waiting for results from a biopsy.
health | - | health | Gets motion sickness on boats.
health | - | health | Has tinnitus in their left ear.
health | - | health | You've had trouble with your mental health this year.
health | - | health | Uses a wheelchair.
health | - | health | Is going to a sleep clinic about their snoring.
health | - | health | Had COVID twice.
health | - | health | Is recovering from a C-section.
health | - | health | Takes medication for high blood pressure.
money | - | - | Has $3,400 in their checking account.
money | - | - | Is trying to build a 6-month emergency fund.
money,work | - | - | Earns most of their income from freelance clients.
money,people | - | - | Is paying $1,800 a month for daycare.
money | - | - | Bought a used car for $9,500.
money | - | - | You owe about $1,200 on your credit card.
money | - | - | Is anxious about rising grocery prices.
money,work | - | - | Has RSUs vesting in June.
money | - | - | Is opening a high-yield savings account.
money,people | - | - | Lends money to friends sometimes and regrets it.
money,places | - | - | Gets a tax refund every year and uses it for travel.
people | - | - | Has a new puppy named Waffles.
people | - | - | Their son plays travel soccer.
people | - | - | Is getting divorced after twelve years.
people | - | - | Has a long-standing feud with their sister.
people | - | - | Is the maid of honor at their cousin's wedding in October.
people | - | - | Your mother-in-law lives nearby.
people | - | - | Is raising two kids on their own.
people | - | - | Has a girlfriend who lives in another city.
people | - | - | Recently adopted a kitten.
people | - | - | I'm close with my grandparents.
people | - | - | Has a group chat with college friends called "The Pod".
places | city | - | Moved to Denver from Chicago last year.
places | city | - | Lives in a two-bedroom in Queens.
places | - | - | Lives on a houseboat.
places,work | city | - | Is spending three months working from Bali.
places | city | - | Has an apartment in Paris and a house in the countryside.
places | city | - | You're from Cork.
places | city | - | Goes to Lake Tahoe every winter.
places | street | - | Their zip code is 60614.
places | city | - | Lived in Seoul for a year as an exchange student.
places | - | - | Wants to buy a place with a yard.
places | city | - | Is flying to Mexico City on Friday.
work | - | - | Is a sous chef at an Italian restaurant.
work | - | - | Works for the city's parks department.
work | - | - | Is studying nursing at community college.
work | - | - | Is pitching a new client next week.
work | - | - | Has been at the same company for nine years.
work | - | - | Is building a SaaS product for dentists.
work | - | - | Gets frustrated with long meetings.
work | - | - | You're a mechanical engineer.
work | - | - | Mentors junior designers on the side.
work | - | - | Is on call this weekend.
work | - | - | Is trying to get into product management.
work | - | - | Is a substitute teacher.
beliefs | - | religion | Is a Sikh and wears a turban.
beliefs | - | politics | Is a lifelong Republican.
beliefs,work | - | - | Believes strongly in public schools.
beliefs | - | religion | Is exploring Buddhism.
beliefs | - | politics | Is canvassing for a city council race.
beliefs | - | - | Thinks billionaires should pay more tax.
beliefs | - | - | Avoids fast fashion for environmental reasons.
beliefs,people | - | religion | Celebrates Eid with extended family.
beliefs | - | - | Is a vocal critic of big tech.
beliefs | - | politics | Voted to leave in the Brexit referendum.
beliefs | - | - | Cares about accessibility in design.
crypto | - | - | Keeps a small bag of PEPE for fun.
crypto | - | - | Has a Base wallet through Coinbase.
crypto | - | - | Is a validator on Cosmos.
crypto | - | - | Uses Jupiter to swap tokens on Solana.
crypto | - | - | Was an early buyer of Ethereum in 2016.
crypto | - | - | Mines Bitcoin with a small ASIC rig.
crypto | - | - | Is worried about a token approval they gave last year.
crypto,money | - | - | Holds most of their net worth in crypto.
crypto | - | - | Lost their seed words in a house fire.
crypto | - | - | You've been asking about Solana staking yields.
habits | - | - | Likes answers with a TL;DR at the top.
habits | - | - | Drinks a lot of sparkling water.
habits | - | - | Goes to spin class three times a week.
habits | - | - | Is a picky eater.
habits | - | - | Hates mornings.
habits | - | - | Plays Dungeons & Dragons every other Friday.
habits | - | - | Collects vintage cameras.
habits | - | - | You always read before bed.
habits | - | - | Doesn't want any motivational fluff in responses.
habits | - | - | Orders Thai takeout most Fridays.
habits | - | - | Does pottery on Sunday afternoons.
habits | - | - | Is trying to cut down on screen time.
other | - | - | Is trying to pick a new laptop for video editing.
other | - | - | Asked how compound interest works.
other | - | - | Owns a Tesla Model 3.
other,people | - | - | Asked for help writing a wedding toast.
other | - | - | Is trying to get rid of fruit flies.
other | - | - | Has an Apple Watch.
other | - | - | Asked about the best way to clean a cast iron pan.
other | - | - | Is learning to drive.
`;

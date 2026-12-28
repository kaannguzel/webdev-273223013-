# Defence notes

<!-- Exercise 5 writes this, before the defence, while the project is fresh.
     These are your own answers, in your own words. The question bank is on the course
     site under Resources → The defence. The committee will not ask whether an agent
     wrote the code; everyone in the room knows it did, and the course required it.
     It will ask whether the system is yours. -->

## What it does

University Lab Booking is a web application that allows students to find available computer workstations and make reservations. Staff members can manage lab resources and view bookings.

For the demonstration, I will sign in with Google, check available workstations, create a booking and show it under My bookings.

## The three files I will open

1. `src/services/bookings.js`, because it contains the booking rules and ownership checks.
2. `src/server.js`, because it shows how HTTP requests are handled and service errors are translated into HTTP responses.
3. `src/public/app.js`, because it handles frontend interactions and displays booking times in the user's local time.


## Decisions I can defend

- Stack: I decided to use Node.js and Express together with my AI assistant. We agreed that this stack would be suitable for my project because I could use JavaScript for both the frontend and backend. I preferred keeping the project simple instead of introducing another programming language or a more complex framework. If I were developing a larger application in the future, I would consider other frameworks depending on the project requirements.

- Where the rules live: I kept the business rules in the service layer so that both HTTP routes and MCP tools can use the same logic. Putting everything inside the routes would make maintenance more difficult. If the project became more complex, I would divide the services into smaller modules.

- Authentication and authorization: I used server-side sessions and Google OAuth. Authentication identifies the user, while authorization determines what the user can do. I wanted students to manage only their own bookings. If the university provided its own authentication system, I would consider integrating it.

- The model, and why that one: I used Gemini to provide workstation suggestions. I wanted this feature to be optional because external APIs can fail. After experiencing quota issues, I understood the importance of having a local fallback. I would consider another provider if reliability became a bigger problem.

- What the MCP server exposes, and what it deliberately does not: The MCP server provides tools for checking available workstations, viewing personal bookings and creating reservations. I kept direct database access outside the MCP tools because the same business rules should apply everywhere. I would add more tools only if they were necessary.

- The database shape: I used a relational database because users, labs, workstations and bookings have clear relationships. I used SQLite for local development and PostgreSQL for deployment. A simple file-based storage solution would make concurrent booking management more difficult. I would reconsider the database design if the application needed to support more users.

## How I know it works

I used automated tests and manual verification to check the application. The latest local test run passed all 69 tests. The service layer achieved 100% coverage for lines, branches and functions, while overall line coverage was 86.33%.

During Exercise 5, I added regression tests before fixing two issues identified during the peer review. The first issue concerned HTTP status codes in the service layer, and the second concerned inconsistent booking time display.

Both sets of tests initially failed and passed after the fixes. GitHub Actions confirmed these results.

I also manually verified Google sign-in on the deployed website and checked that the health endpoint reported a connected database.

High test coverage does not guarantee that the application is completely free of bugs. Some production scenarios still require manual verification.

## What is wrong with it

1. Production inventory and persistence: The deployed application currently needs demo workstation data. I still need to verify that bookings survive a redeployment.

2. Authentication: Google sign-in was successfully tested, but some live session and account-linking scenarios still need verification.

3. Accessibility: Testing on a real mobile device and with a screen reader is still incomplete.

4. AI integration: Gemini quota limitations affected my development experience. The fallback mechanism reduces the impact, but live provider reliability and actual costs still need verification.

## The thing in this repository I did not write and cannot explain

The part I understand the least is the Gemini API integration. I know what it does and how it provides workstation suggestions, but I cannot fully explain every technical detail behind it. Honestly, I did not enjoy working with Gemini because I constantly encountered quota and rate limit errors. Sometimes a task that should have taken five minutes took me an hour. This made the lab exercises frustrating and less enjoyable for me. However, it also helped me understand why fallback mechanisms are important when working with external APIs.

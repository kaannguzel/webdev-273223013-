import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { validateSession } from "../src/services/auth.js";
import { getAvailableWorkstations } from "../src/services/labs.js";
import { getUserBookings, createBooking } from "../src/services/bookings.js";
import { initDb, getDb } from "../src/db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

await initDb();
const bookingsMigrationPath = path.join(__dirname, "../migrations/002_bookings.sql");
if (fs.existsSync(bookingsMigrationPath)) {
  getDb().exec(fs.readFileSync(bookingsMigrationPath, "utf8"));
}
const sessionsMigrationPath = path.join(__dirname, "../migrations/003_sessions.sql");
if (fs.existsSync(sessionsMigrationPath)) {
  getDb().exec(fs.readFileSync(sessionsMigrationPath, "utf8"));
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

async function getAuthenticatedUser() {
  const sessionId = process.env.MCP_SESSION_ID || process.env.SESSION_ID || process.env.TOKEN;
  return validateSession(sessionId);
}

rl.on("line", async (line) => {
  if (!line.trim()) return;

  try {
    const message = JSON.parse(line);

    console.error("Received:", message);

    if (message.method === "initialize") {
      const response = {
        jsonrpc: "2.0",
        id: message.id,
        result: {
          protocolVersion: message.params.protocolVersion,
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: "webdev-course-mcp",
            version: "1.0.0",
          },
        },
      };

      process.stdout.write(JSON.stringify(response) + "\n");

    } else if (message.method === "notifications/initialized") {
      return;

    } else if (message.method === "tools/list") {
      const response = {
        jsonrpc: "2.0",
        id: message.id,
        result: {
          tools: [
            {
              name: "find_lecture",
              description:
                "Return the title and topics of a course lecture given its lecture number.",
              inputSchema: {
                type: "object",
                properties: {
                  number: {
                    type: "integer",
                    description: "Lecture number from 1 to 10",
                  },
                },
                required: ["number"],
              },
            },
            {
              name: "list_lectures",
              description:
                "Return a list of all course lectures with their numbers and titles.",
              inputSchema: {
                type: "object",
                properties: {},
              },
            },
            {
              name: "available_workstations",
              description:
                "List available lab workstations for a selected day and time range, excluding conflicting bookings.",
              inputSchema: {
                type: "object",
                properties: {
                  day: {
                    type: "string",
                    description: "The date to check availability for (YYYY-MM-DD)",
                  },
                  start_time: {
                    type: "string",
                    description: "Optional start time",
                  },
                  end_time: {
                    type: "string",
                    description: "Optional end time",
                  },
                },
                required: ["day"],
              },
            },
            {
              name: "my_bookings",
              description:
                "List current bookings belonging to the signed-in student.",
              inputSchema: {
                type: "object",
                properties: {},
              },
            },
            {
              name: "book_workstation",
              description:
                "Create a booking for an available workstation and refuse conflicting bookings.",
              inputSchema: {
                type: "object",
                properties: {
                  workstation_id: {
                    type: "integer",
                    description: "The ID of the workstation to book",
                  },
                  start_time: {
                    type: "string",
                    description: "Start time of the booking (ISO format)",
                  },
                  end_time: {
                    type: "string",
                    description: "End time of the booking (ISO format)",
                  },
                },
                required: ["workstation_id", "start_time", "end_time"],
              },
            },
          ],
        },
      };

      process.stdout.write(JSON.stringify(response) + "\n");

    } else if (message.method === "tools/call") {
      const toolName = message.params?.name;
      const args = message.params?.arguments || {};
      const user = await getAuthenticatedUser();

      const lecturesPath = path.join(__dirname, "lectures.json");
      const lectures = JSON.parse(
        fs.readFileSync(lecturesPath, "utf8")
      );

      if (toolName === "find_lecture") {
        const lecture = lectures.find(
          (item) => item.number === args?.number
        );

        if (!lecture) {
          const response = {
            jsonrpc: "2.0",
            id: message.id,
            result: {
              content: [
                {
                  type: "text",
                  text: `Lecture ${args?.number} was not found.`,
                },
              ],
              isError: true,
            },
          };

          process.stdout.write(JSON.stringify(response) + "\n");
          return;
        }

        const response = {
          jsonrpc: "2.0",
          id: message.id,
          result: {
            content: [
              {
                type: "text",
                text: `Lecture ${lecture.number}: ${lecture.title}\nTopics: ${lecture.topics}`,
              },
            ],
            isError: false,
          },
        };

        process.stdout.write(JSON.stringify(response) + "\n");

      } else if (toolName === "list_lectures") {
        const lectureList = lectures
          .map((lecture) => `${lecture.number} - ${lecture.title}`)
          .join("\n");

        const response = {
          jsonrpc: "2.0",
          id: message.id,
          result: {
            content: [
              {
                type: "text",
                text: lectureList,
              },
            ],
            isError: false,
          },
        };

        process.stdout.write(JSON.stringify(response) + "\n");

      } else if (toolName === "available_workstations") {
        if (!user) {
          const response = {
            jsonrpc: "2.0",
            id: message.id,
            result: {
              content: [{ type: "text", text: "Unauthorized" }],
              isError: true,
            },
          };
          process.stdout.write(JSON.stringify(response) + "\n");
          return;
        }

        try {
          const available = await getAvailableWorkstations({
            day: args.day,
            start_time: args.start_time,
            end_time: args.end_time,
          });

          const text = available
            .map(
              (lab) =>
                `Lab: ${lab.name}\n` +
                lab.workstations.map((w) => `  - [ID: ${w.id}] ${w.name}`).join("\n")
            )
            .join("\n\n");

          const response = {
            jsonrpc: "2.0",
            id: message.id,
            result: {
              content: [{ type: "text", text: text || "No available workstations." }],
              isError: false,
            },
          };
          process.stdout.write(JSON.stringify(response) + "\n");
        } catch (err) {
          const response = {
            jsonrpc: "2.0",
            id: message.id,
            result: {
              content: [{ type: "text", text: err.message }],
              isError: true,
            },
          };
          process.stdout.write(JSON.stringify(response) + "\n");
        }

      } else if (toolName === "my_bookings") {
        if (!user || user.role !== "student") {
          const response = {
            jsonrpc: "2.0",
            id: message.id,
            result: {
              content: [{ type: "text", text: "Unauthorized: Student role required" }],
              isError: true,
            },
          };
          process.stdout.write(JSON.stringify(response) + "\n");
          return;
        }

        try {
          const bookings = await getUserBookings(user.id);
          const text = bookings
            .map(
              (b) =>
                `Booking ID: ${b.id}, Workstation ID: ${b.workstation_id}, Start: ${b.start_time}, End: ${b.end_time}`
            )
            .join("\n");

          const response = {
            jsonrpc: "2.0",
            id: message.id,
            result: {
              content: [{ type: "text", text: text || "You have no bookings." }],
              isError: false,
            },
          };
          process.stdout.write(JSON.stringify(response) + "\n");
        } catch (err) {
          const response = {
            jsonrpc: "2.0",
            id: message.id,
            result: {
              content: [{ type: "text", text: err.message }],
              isError: true,
            },
          };
          process.stdout.write(JSON.stringify(response) + "\n");
        }

      } else if (toolName === "book_workstation") {
        if (!user || user.role !== "student") {
          const response = {
            jsonrpc: "2.0",
            id: message.id,
            result: {
              content: [{ type: "text", text: "Unauthorized: Student role required" }],
              isError: true,
            },
          };
          process.stdout.write(JSON.stringify(response) + "\n");
          return;
        }

        try {
          // Trusted identity: ignore any user_id supplied in arguments to prevent impersonation
          const booking = await createBooking({
            workstation_id: args.workstation_id,
            user_id: user.id,
            start_time: args.start_time,
            end_time: args.end_time,
          });

          const response = {
            jsonrpc: "2.0",
            id: message.id,
            result: {
              content: [
                {
                  type: "text",
                  text: `Successfully booked workstation ${booking.workstation_id} (Booking ID: ${booking.id}) from ${booking.start_time} to ${booking.end_time}`,
                },
              ],
              isError: false,
            },
          };
          process.stdout.write(JSON.stringify(response) + "\n");
        } catch (err) {
          const response = {
            jsonrpc: "2.0",
            id: message.id,
            result: {
              content: [{ type: "text", text: err.message }],
              isError: true,
            },
          };
          process.stdout.write(JSON.stringify(response) + "\n");
        }

      } else {
        const response = {
          jsonrpc: "2.0",
          id: message.id,
          error: {
            code: -32602,
            message: `Unknown tool: ${toolName}`,
          },
        };

        process.stdout.write(JSON.stringify(response) + "\n");
      }

    } else {
      const response = {
        jsonrpc: "2.0",
        id: message.id,
        error: {
          code: -32601,
          message: `Unknown method: ${message.method}`,
        },
      };

      process.stdout.write(JSON.stringify(response) + "\n");
    }

  } catch (error) {
    console.error("Invalid JSON:", error.message);
  }
});

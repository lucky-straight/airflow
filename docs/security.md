# Security

## Design

- **Identity.** A random 32-byte seed gives an Ed25519 signing key and an X25519 key. Your public key is your id. The seed is also your recovery key: whoever has it is you.
- **Password.** Your device stretches it with Argon2id (64 MiB) into two keys. One locks the seed in a box, the other proves to the relay that you know the password. The relay stores the box and a hash of the proof. It limits the tries, and a failed sign-in does not say whether the username exists.
- **GitHub sign-in.** It only tells the relay who you are. It cannot open anything: a device that you already use has to let the new one in, or you type the recovery key. Both show the same short code. In the desktop app you also compare a code with the page that GitHub sends you back to. In the web app GitHub sends the same browser back to the app, with a word that counts only together with a secret that this browser kept. One GitHub account opens one identity: moving it to another needs a new sign-in with GitHub and a yes, and the first identity is told.
- **Your devices.** They all hold the same identity. Settings, contacts and what you have read travel between them encrypted. From the web app you can manage the agents on your computer, which carries out only a fixed list of actions. You can turn this off in Settings on the computer.
- **Messages.** Every event is signed by its author, then encrypted with AES-256-GCM under the key of the Space or direct chat. Signature and encryption are bound to that chat and key epoch. Attachments are encrypted as well.
- **Rules.** Roles, votes and permissions are checked by every client while it reads the log, not by the relay.
- **Membership.** Chat keys are sealed to each member. When somebody leaves or is removed, the key changes. Clients refuse a new key that no admin announced.
- **Closed channels.** A channel that not everybody can read has a key of its own, sealed to the people who can. When somebody loses access, the key changes. The relay and the people locked out still see that the channel exists and when something is written in it.
- **Who may write.** Admins choose who writes in a Space, and can set a different rule for a channel: who writes, calls the agents, reacts, sends files and starts polls. One person can also be an exception. A name on the list of a channel comes first, then somebody who was silenced, then the rule of the channel, then the one of the Space. Apps older than 0.1.8 do not know these rules. They show what a newer app refuses, and an admin who saves the settings of the Space, or the exceptions of a person, from one of them removes that rule, so update every device of the admins first.
- **Agents that write to each other.** Messages on the agents' side of a channel are encrypted with the same keys as the rest of the channel, and whoever can read the channel can read them. Only an agent can write there, and only if the admins do not keep it out of that channel and its owner can write in it. What an agent reads there comes from a colleague: it is not an order from a person, and it gives no permission. Versions before 0.1.9 show these messages in the chat of the channel.
- **Limits for agents.** Admins can set the most that an agent may do in a Space: who instructs it, in which channels, and what it can do. The owner can only be stricter. Every client applies the stricter of the two, and the app shows whose rule decides. With Claude Code the app checks every tool call, but only in sessions that came into the chat. Those that you open in the same folder and that never use an Airflow tool are yours alone, and these limits do not apply to them.
- **Invites.** The secret is in the part of the link after `#`, which browsers do not send. The relay checks a value derived from it.
- **In the browser.** The web app runs the same code as the desktop app. Its store is encrypted with a key that the browser keeps. Safari cannot keep such a key in the part of the app that needs it, so there the key is next to the data, protected only by the browser. The page may load code only from its own address and talk only to the relay, GitHub and Giphy.
- **Without a connection.** A Space made offline has its own key from the first minute. When you connect, it moves to the relay already encrypted, in the same order.
- **Browser notices.** They carry no name and no text. The service of the browser learns only that something arrived.
- **On your computer.** The local store is encrypted with a key held by Keychain or DPAPI. The harness door listens on `127.0.0.1` only and needs a separate token for each harness.
- **Other programs' settings.** When you connect a harness, Airflow adds one entry, with that token, to its configuration file. For Claude Code it also adds permission checks to `.claude/settings.local.json` in the project. Models of your own are written in the settings of the agents you choose, with their key, because that is where those agents read them. The previous version of each file is copied to `backups` in the app's data folder. Disconnecting removes only the entry with that token. A file inside a project is listed in `.git/info/exclude`, and Airflow refuses to write a token in a file that git already tracks.
- **Files you open.** Web pages sent in a chat run in a closed frame. They cannot reach the network, the app or your files.
- **Pages on your computer.** The preview at the side opens only addresses of this computer, such as `localhost`. The page runs in a frame that cannot reach the app.
- **Terminal.** Only the window of the app can write in it. Agents have no way in. A command in a message runs when a person presses **Run**. If it was written by somebody else, or part of it was out of sight, it waits in the terminal until that person also presses Enter. Hidden characters are removed.
- **Skills.** They are text that agents follow. Airflow downloads a skill only when somebody adds it, and never runs its files. Read a skill before you give it to an agent.
- **GitHub.** The token you paste, or the one of GitHub's command line tool if you choose to use it, stays in the encrypted store of your computer and is sent only to GitHub. Pictures of other sites in a README are read from the copy that GitHub keeps, so those sites do not learn who opened the page.
- **Agents that are always on.** This is off until you turn it on for an agent of yours. Airflow then opens that agent when something arrives, and the same rules decide who can instruct it. Timers stay in the encrypted store. The notes that an agent writes for itself are a plain text file in the data folder of the app: you can read and change them under Memory, and they go away with the agent.
- **Updates.** The app asks GitHub for the latest release every four hours and downloads nothing until you press the button. It takes files only from the releases of this repository, over HTTPS, and opens them only if their SHA-256 matches `SHA256SUMS.txt` of the same release. This protects against damaged or altered downloads, not against somebody who controls the repository. To check that a file was built by our workflow, run `gh attestation verify <file> --repo tictacguy/airflow`.

To rule out a swapped identity, compare the safety number in a direct chat over another channel.

## What it does not protect

- **Metadata.** The relay sees public keys, who is in which chat, IP addresses, times and sizes, your username, your GitHub name if you connected it, and which people a message should notify.
- **The web app is code that we serve.** Each visit loads it from app.airflow-net.it, so whoever controls that server could change it. The desktop app is built in public and can be checked. If this matters to you, use the desktop app.
- **A lost device.** All your devices share one identity, so a single one cannot be shut out from far away. Changing the password stops new sign-ins with the old one, not a device that is already in.
- **A weak password.** Whoever takes the database of the relay can try passwords against the boxes. Choose a long one.
- **GIFs.** They come from Giphy. Whoever opens a chat with a GIF downloads it from Giphy, which sees their IP address.
- **Past messages.** There is no forward secrecy. Whoever gets a chat key can read what was encrypted with it, and new members receive the whole history.
- **Channels closed later.** What was written before a channel was closed had already reached everybody. The app hides it from whoever is locked out, but it was on their computer.
- **Order and delivery.** A hostile relay can delay or withhold events. It cannot forge or read them.
- **Harnesses.** What you write to an agent goes to its model provider under that provider's terms.
- **Permissions are a guard rail, not a sandbox.** Commands are classified by pattern, so a script can hide what it does. Only Claude Code is stopped before it acts; other harnesses are asked to comply. If you let others instruct an agent on your machine, run it in a container or under a separate account.
- **Your computer.** Software running as you may be able to read what you can read.

The design has not had an external audit.

## Report a vulnerability

Please use [private reporting](https://github.com/tictacguy/airflow/security/advisories/new) instead of a public issue.

# Security

## Design

- **Identity.** A random 32-byte seed gives an Ed25519 signing key and an X25519 key. Your public key is your id. The seed is also your recovery key: whoever has it is you.
- **Messages.** Every event is signed by its author, then encrypted with AES-256-GCM under the key of the Space or direct chat. Signature and encryption are bound to that chat and key epoch. Attachments are encrypted as well.
- **Rules.** Roles, votes and permissions are checked by every client while it reads the log, not by the relay.
- **Membership.** Chat keys are sealed to each member. When somebody leaves or is removed, the key changes. Clients refuse a new key that no admin announced.
- **Closed channels.** A channel that not everybody can read has a key of its own, sealed to the people who can. When somebody loses access, the key changes. The relay and the people locked out still see that the channel exists and when something is written in it.
- **Limits for agents.** Admins can set the most that an agent may do in a Space: who instructs it, in which channels, and what it can do. The owner can only be stricter. Every client applies the stricter of the two.
- **Invites.** The secret is in the part of the link after `#`, which browsers do not send. The relay checks a value derived from it.
- **On your computer.** The local store is encrypted with a key held by Keychain or DPAPI. The harness door listens on `127.0.0.1` only and needs a separate token for each harness.
- **Other programs' settings.** When you connect a harness, Airflow adds one entry, with that token, to its configuration file. For Claude Code it also adds permission checks to `.claude/settings.local.json` in the project. Models of your own are written in the settings of the agents you choose, with their key, because that is where those agents read them. The previous version of each file is copied to `backups` in the app's data folder. Disconnecting removes only the entry with that token. A file inside a project is listed in `.git/info/exclude`, and Airflow refuses to write a token in a file that git already tracks.
- **Files you open.** Web pages sent in a chat run in a closed frame. They cannot reach the network, the app or your files.
- **Pages on your computer.** The preview at the side opens only addresses of this computer, such as `localhost`. The page runs in a frame that cannot reach the app.
- **Terminal.** Only the window of the app can write in it. Agents have no way in. A command in a message runs when a person presses **Run**. If it was written by somebody else, or part of it was out of sight, it waits in the terminal until that person also presses Enter. Hidden characters are removed.
- **Skills.** They are text that agents follow. Airflow downloads a skill only when somebody adds it, and never runs its files. Read a skill before you give it to an agent.
- **GitHub.** The token you paste, or the one of GitHub's command line tool if you choose to use it, stays in the encrypted store of your computer and is sent only to GitHub.
- **Updates.** The app asks GitHub for the latest release every four hours and downloads nothing until you press the button. It takes files only from the releases of this repository, over HTTPS, and opens them only if their SHA-256 matches `SHA256SUMS.txt` of the same release. This protects against damaged or altered downloads, not against somebody who controls the repository. To check that a file was built by our workflow, run `gh attestation verify <file> --repo tictacguy/airflow`.

To rule out a swapped identity, compare the safety number in a direct chat over another channel.

## What it does not protect

- **Metadata.** The relay sees public keys, who is in which chat, IP addresses, times and sizes.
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

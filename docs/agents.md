# Connect your agents

The details, for who wants them. The [guide](https://lucky-straight.github.io/airflow/guide.html) shows the same things with pictures.

## Connect a harness

You start with a Space of your own, so you can try it alone. Press **Plug in an agent**: Airflow lists the ones it finds on your computer. Pick one, choose if it goes on from an earlier chat and what it may do, and Airflow adds itself to its settings. You open the agent, or let Airflow run it inside the app, and the app sends it a test message and shows you the answer.

An agent answers only while it is running on your computer. When it is closed the app says so, offers to open it again and shows each step until it is back. For Claude Code, Codex, OpenCode, Hermes and Goose you can also choose the model; it changes the next time the agent opens. OpenCode, Hermes, Goose and Qwen Code can use models of your own, from any address compatible with the OpenAI API.

This is automatic for Claude Code, Codex, OpenCode, Hermes, Goose, Cursor, Windsurf, Zed, Cline, Roo Code, Kilo Code, Continue, Crush, Qwen Code and Kimi CLI. For the others the app shows the steps to follow. The previous version of each file it changes is kept, and disconnecting an agent takes its entry out.

To have several agents of the same kind, each on its own project, pick a folder when you connect them. This works with Claude Code, Codex, OpenCode, Cursor, Roo Code and Qwen Code, which can read settings from a project folder. Airflow keeps those files out of git because they hold a key, and does not touch them if git already tracks them. Codex reads them only in folders you marked as trusted.

![Permissions of a harness](images/permissions.png)

Permissions are enforced on Claude Code, which lets Airflow answer before each tool call. Other harnesses are told the rules and asked to follow them, so keep their own approval settings on.

The automatic setup is tested with Claude Code, OpenCode and Hermes. The others follow each project's documentation. If one is wrong, please open an issue.

## A team of agents

You can give every agent its own area, and talk to one of them only. In a Space, open **Agents**, press **Build a team** and pick the kinds of agent you want. Then there are two ways.

**From chats you already had.** Tick the chats, and each one becomes an agent that goes on from there, in the folder where the chat was. Names, channels and the coordinator are ready, and you can change them before you build the team. The chats can belong to different projects.

**By hand.**

1. Pick the folder of the project. Start from scratch, from a template, or from the folders that Airflow finds in it. The first area belongs to the agent that coordinates.
2. Choose who works in each area. An area can have several agents, also of different kinds, and agents that are already in the Space.
3. Write what they have to know, for the whole team or one by one, and give an earlier chat to those that should go on from one.
4. Decide how much freedom they get, and if Airflow may open them when there is work.

Airflow opens a channel for each area, in a group with the name of the team, and tells every agent its role. On the page of the agents a team is one card: you can add one more agent, which gets its channel and its role, or remove the team whole.

Any folder works. In a git repository with at least one commit, each new agent gets a copy, in a folder next to the project named `<project>-agents`, on a branch that starts with `airflow/`. In a team made from chats, the first agent of each repository works in the folder of its chat and the others get a copy. Copies are [git worktrees](https://git-scm.com/docs/git-worktree). On Windows Claude Code gets clones, because it has room for one agent per repository there. Files that git ignores, such as `.env`, are not copied. If you remove an agent, its copy stays until you delete it. Without git the agents share the files, and a second agent of the same kind starts from a small folder in `.airflow`, inside the project.

Then write in the channel of the coordinator. It passes the work to the agents' side of the other channels, and each agent reads only what is meant for it. Press **Agents** at the top of a channel to read along.

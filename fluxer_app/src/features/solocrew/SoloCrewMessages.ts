// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: strings for SoloCrew's settings window.

import type {MessageDescriptor} from '@lingui/core';
import {msg} from '@lingui/core/macro';

export const SOLOCREW_SETTINGS_DESCRIPTOR = msg({
	message: 'SoloCrew settings',
	comment: 'Label of the community rail button that opens SoloCrew’s settings on the Mac, and that window’s title.',
});
export const FOLDER_TAB_DESCRIPTOR = msg({
	message: 'Folder',
	comment: 'Tab in SoloCrew settings for the folder the agents work in.',
});
export const SPRITE_TAB_DESCRIPTOR = msg({
	message: 'Steward',
	comment: 'Tab in SoloCrew settings for the Steward, the Claude Code agent that runs on this Mac.',
});
export const FOLDER_HEADING_DESCRIPTOR = msg({
	message: 'SoloCrew folder',
	comment: 'Heading on the Folder tab of SoloCrew settings.',
});
export const FOLDER_DESCRIPTION_DESCRIPTOR = msg({
	message: 'Your agents work in this folder on this Mac. The Steward starts here.',
	comment: 'Explains the SoloCrew folder on the Folder tab of SoloCrew settings.',
});
export const CHANGE_FOLDER_DESCRIPTOR = msg({
	message: 'Change…',
	comment: 'Button that opens a folder picker to change the SoloCrew folder.',
});
export const FOLDER_GIT_REPOSITORY_DESCRIPTOR = msg({
	message: 'Its history is kept outside it, in SoloCrew’s own folder: ~/.solocrew/workspace.git by default.',
	comment:
		'Said under the SoloCrew folder on the Folder tab of SoloCrew settings when SoloCrew keeps its git history. Keep the path as it is.',
});
export const FOLDER_GIT_MISSING_DESCRIPTOR = msg({
	message:
		'It has no history yet: git isn’t installed on this Mac. Install Apple’s Command Line Tools, which include git, then check again. The Steward and agents run without it meanwhile.',
	comment:
		'Said under the SoloCrew folder on the Folder tab when git is missing on this Mac; buttons to install the Command Line Tools and to check again follow. Command Line Tools is the name of Apple’s developer tools, keep it as Apple does in your language.',
});
export const FOLDER_GIT_FAILED_DESCRIPTOR = msg({
	message: 'It has no history: {reason}',
	comment:
		'Said under the SoloCrew folder on the Folder tab when SoloCrew couldn’t keep its git history; a button to check again follows. {reason} is why, in English.',
});
export const INSTALL_GIT_DESCRIPTOR = msg({
	message: 'Install git',
	comment: 'Button on the Folder tab that opens Apple’s installer for the Command Line Tools, which include git.',
});
export const GIT_INSTALLER_OPENED_DESCRIPTOR = msg({
	message: 'Apple’s installer opened in a window of its own. It takes a few minutes; check again once it’s done.',
	comment: 'Shown on the Folder tab after Install git opened Apple’s installer for the Command Line Tools.',
});
export const GIT_INSTALLER_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t open Apple’s installer: {reason}',
	comment:
		'Shown on the Folder tab when Install git couldn’t open Apple’s installer. {reason} is what macOS said, in English.',
});
export const SPRITE_INTRO_DESCRIPTOR = msg({
	message:
		'The Steward is Claude Code running on this Mac to set up your SoloCrew agent team. Give it an independent config folder of its own—your agents’ skills and memory will all live there. It also gets its own channel, where you can ask it to create agents or adjust any agent settings. Simply put, it’s the expert that knows SoloCrew’s architecture inside out and tailors an agent team to you.',
	comment: 'Introduction on the Steward tab of SoloCrew settings before the Steward is set up.',
});
export const CLAUDE_CONFIG_DESCRIPTOR = msg({
	message: 'Claude config',
	comment: 'Heading above the list of Claude Code config folders the Steward can use.',
});
export const ADD_CLAUDE_CONFIG_DESCRIPTOR = msg({
	message: 'Add a config folder…',
	comment: 'Button that opens a folder picker to add a Claude Code config folder.',
});
export const NO_CLAUDE_CONFIG_DESCRIPTOR = msg({
	message: 'No Claude config yet. Add the folder of one you use.',
	comment: 'Shown when this Mac has no Claude Code config folder to offer.',
});
export const CHECKING_DESCRIPTOR = msg({
	message: 'Checking this Mac…',
	comment: 'Shown while SoloCrew checks that this Mac has what the Steward needs.',
});
export const MISSING_TOOLS_DESCRIPTOR = msg({
	message: 'Missing on this Mac: {tools}. Install them in Terminal, then check again.',
	comment:
		'Lists the command line tools the Steward needs that this Mac lacks. {tools} is a list such as "tmux, claude".',
});
export const CHECK_AGAIN_DESCRIPTOR = msg({
	message: 'Check again',
	comment: 'Button that checks this Mac again after installing tools or signing in.',
});
export const NOT_SIGNED_IN_DESCRIPTOR = msg({
	message: 'This config isn’t signed in to Claude. Sign in from Terminal, then check again:',
	comment: 'Shown above the command that signs a Claude Code config in.',
});
export const PLUGIN_WILL_INSTALL_DESCRIPTOR = msg({
	message: 'The Discord channel plugin will be installed in this config and turned on for the SoloCrew folder only.',
	comment: 'Tells the user that setting up the Steward installs Claude Code’s Discord channel plugin.',
});
export const COMMUNITY_DESCRIPTOR = msg({
	message: 'Community',
	comment: 'Heading above the choice of community the Steward joins.',
});
export const NEW_COMMUNITY_DESCRIPTOR = msg({
	message: 'A new community',
	comment: 'Option to create a new community for the Steward.',
});
export const COMMUNITY_NAME_DESCRIPTOR = msg({
	message: 'Community name',
	comment: 'Label of the name field for a new community made for the Steward.',
});
export const SPRITE_NAME_DESCRIPTOR = msg({
	message: 'Steward name',
	comment: 'Label of the field for the Steward’s bot name.',
});
export const SETTING_UP_DESCRIPTOR = msg({
	message: 'Setting up the Steward…',
	comment: 'Shown while the Steward’s bot, community and channel are created and it starts.',
});
export const SETUP_FAILED_DESCRIPTOR = msg({
	message: 'Setup stopped: {error} Trying again continues where it stopped.',
	comment: 'Shown when setting up the Steward fails. {error} is the reason.',
});
export const SPRITE_RUNNING_DESCRIPTOR = msg({
	message: 'Running',
	comment: 'Status of the Steward: running and connected.',
});
export const SPRITE_STOPPED_DESCRIPTOR = msg({
	message: 'Stopped',
	comment: 'Status of the Steward: not running.',
});
export const SPRITE_WAITING_DESCRIPTOR = msg({
	message: 'Waiting for you',
	comment: 'Status of the Steward: Claude Code is starting or waits for an answer in its window.',
});
export const SPRITE_STARTING_DESCRIPTOR = msg({
	message: 'Starting…',
	context: 'solocrew-status',
	comment: 'Status of the Steward or an agent: its start was asked for and isn’t over yet; there is nothing to answer.',
});
export const SPRITE_FAILED_DESCRIPTOR = msg({
	message: 'Failed to start',
	comment: 'Status of the Steward: it couldn’t start or has exited.',
});
export const START_DESCRIPTOR = msg({
	message: 'Start',
	comment: 'Button that starts the Steward.',
});
export const STOP_DESCRIPTOR = msg({
	message: 'Stop',
	comment: 'Button that stops the Steward.',
});
export const RESTART_DESCRIPTOR = msg({
	message: 'Restart',
	comment: 'Button that restarts the Steward.',
});
export const OPEN_CHANNEL_DESCRIPTOR = msg({
	message: 'Open its channel',
	comment: 'Button that goes to the Steward’s channel.',
});
export const ATTACH_DESCRIPTOR = msg({
	message: 'To see its window, run this in Terminal:',
	comment: 'Shown above the tmux command that opens the Steward’s window.',
});
export const LAST_LINES_DESCRIPTOR = msg({
	message: 'The last lines in its window:',
	comment: 'Shown above the last lines of the Steward’s terminal window when it isn’t running well.',
});
export const PROBLEM_NOT_SET_UP_DESCRIPTOR = msg({
	message: 'The Steward isn’t fully set up.',
	comment: 'Why the Steward didn’t start.',
});
export const PROBLEM_MISSING_TOOLS_DESCRIPTOR = msg({
	message: 'tmux or Claude Code is missing on this Mac.',
	comment: 'Why the Steward didn’t start.',
});
export const PROBLEM_NOT_SIGNED_IN_DESCRIPTOR = msg({
	message: 'The Steward’s Claude config isn’t signed in. Sign it in from Terminal, then start it again:',
	comment: 'Why the Steward didn’t start; the command that signs its config in follows.',
});
export const PROBLEM_BUN_INSTALL_DESCRIPTOR = msg({
	message:
		'Couldn’t install bun, which the Discord channel plugin needs. Check your internet connection, then try again.',
	comment:
		'Why the Steward didn’t start: no bun on this Mac, and downloading it failed. bun runs Claude Code’s Discord channel plugin.',
});
export const PROBLEM_PLUGIN_INSTALL_DESCRIPTOR = msg({
	message: 'Couldn’t install the Discord channel plugin.',
	comment: 'Why the Steward didn’t start.',
});
export const PROBLEM_PLUGIN_INCOMPATIBLE_DESCRIPTOR = msg({
	message: 'This version of the Discord channel plugin isn’t supported yet, so it was left unchanged.',
	comment: 'Why the Steward didn’t start: the plugin changed and SoloCrew can’t point it at this server.',
});
export const PROBLEM_TMUX_DESCRIPTOR = msg({
	message: 'tmux couldn’t open the Steward’s window.',
	comment: 'Why the Steward didn’t start.',
});
export const PROBLEM_WINDOW_TAKEN_DESCRIPTOR = msg({
	message:
		'A tmux window called steward is already open in its session, and SoloCrew didn’t open it, so it’s left alone. Close or rename it, then start the Steward.',
	comment: 'Why the Steward didn’t start: the user has their own tmux window with the Steward’s name.',
});
export const SKIP_PERMISSIONS_LABEL_DESCRIPTOR = msg({
	message: 'Don’t ask before each action',
	comment: 'Checkbox in SoloCrew settings that starts the Steward or an agent with --dangerously-skip-permissions.',
});
export const SKIP_PERMISSIONS_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'Starts Claude Code with --dangerously-skip-permissions. Claude then does anything it decides to, such as running commands or changing files, without asking you first.',
	comment: 'Explains the checkbox that turns off the Steward’s or an agent’s permission prompts.',
});
export const RESTART_TO_APPLY_DESCRIPTOR = msg({
	message: 'Restart the Steward for this to take effect.',
	comment: 'Shown after changing the Steward’s permission choice.',
});
export const PERMISSION_REPLY_DESCRIPTOR = msg({
	message:
		'It answers in its channel without asking. Anything else its Claude config asks about comes to you as a direct message: reply yes <code> or no <code>.',
	comment:
		'How to answer the Steward’s or an agent’s permission requests; <code> stands for the five letters in the request.',
});
export const PROBLEM_START_ERROR_DESCRIPTOR = msg({
	message: 'The Steward couldn’t start: {reason}',
	comment:
		'Why the Steward didn’t start: something failed before its window opened. {reason} is the error, in English.',
});
export const STILL_WITHOUT_ASKING_DESCRIPTOR = msg({
	message: 'It still runs without asking until you restart it.',
	comment:
		'Shown while the running Steward or agent was started without permission prompts but the saved choice is to ask.',
});
export const SET_UP_ELSEWHERE_DESCRIPTOR = msg({
	message:
		'This Mac’s Steward is being set up by {owner} on {server}. Sign in as that account on that server to finish it.',
	comment:
		'Shown instead of the setup form when another account started the Steward’s setup. {owner} is an account name, {server} a host name.',
});
export const OWNED_ELSEWHERE_DESCRIPTOR = msg({
	message: 'This Steward belongs to {owner} on {server} and only listens to that account.',
	comment:
		'Shown on the Steward page when the signed-in account isn’t its owner. {owner} is an account name, {server} a host name.',
});
export const ANSWER_IN_WINDOW_DESCRIPTOR = msg({
	message: 'No direct message? Answer in the Steward’s window instead: the command above opens it.',
	comment: 'Under the note about permission requests by direct message; points to the tmux attach command shown above.',
});
export const CREATE_AGENT_DESCRIPTOR = msg({
	message: 'Create an Agent',
	comment:
		'Option in the add-a-community dialog on the Mac, and the title of its view, that makes a Claude Code agent running on this Mac with a bot of its own in a community.',
});
export const AGENT_COMMUNITY_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'Choose the community the agent joins. Only communities where you can add its bot, make its channel and give it its nickname are listed.',
	comment: 'Explains the community field of Create an Agent.',
});
export const NO_AGENT_COMMUNITIES_DESCRIPTOR = msg({
	message:
		'None of your communities lets you create an agent, which takes these permissions: {permissions}. Create a community of your own, or ask a community’s owner for them.',
	comment:
		'Shown in Create an Agent when no community the user is in lets them add the agent’s bot and make its channel. {permissions} lists the permissions’ names as the permission settings show them.',
});
export const AGENT_NAME_DESCRIPTOR = msg({
	message: 'Agent name',
	comment: 'Label of the name field in Create an Agent.',
});
export const AGENT_NAME_DESCRIPTION_DESCRIPTOR = msg({
	message: 'Its bot, its channel and its window on this Mac are named after it.',
	comment: 'Under the agent name field in Create an Agent.',
});
export const AGENT_NAME_UNUSABLE_DESCRIPTOR = msg({
	message: 'This name can’t be used. Try a shorter or different one.',
	comment:
		'Under the agent name field in Create an Agent, when the name has a control character, such as a pasted tab, or the server wouldn’t accept it for the agent’s channel, for example because it is too long once lowercased.',
});
export const AGENT_NAME_TAKEN_DESCRIPTOR = msg({
	message: 'Another agent, or a Steward, already has this name.',
	comment:
		'Under the agent name field in Create an Agent, when the name is the Steward’s window name, another agent’s or a Steward on another Mac’s, ignoring case.',
});
export const AGENT_NAME_FIXED_DESCRIPTOR = msg({
	message: 'Its bot was already made with this name, so the name stays.',
	comment:
		'Under the agent name in Create an Agent, which can’t be changed because an earlier try that failed already made the agent’s bot under this name, and under the name of an agent being edited.',
});
export const USERNAME_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'Its bot’s username, which its direct messages, such as its permission requests, show. In its community, the bot shows the agent’s name, up to its first 32 characters.',
	comment:
		'Under the username field of an agent’s bot, in Create an Agent and in an agent’s edit. Direct messages have no community, so they show the username; in the community the bot’s nickname is the agent’s name, cut to the server’s 32-character limit for nicknames.',
});
export const STEWARD_USERNAME_DESCRIPTION_DESCRIPTOR = msg({
	message: 'Its bot’s username, which its channel and direct messages show.',
	comment:
		'Under the username field of a Steward’s bot, in the Steward tab’s setup of this Mac’s Steward and in Add a Steward on another device. A Steward’s bot has no nickname, so its channel shows the username too.',
});
export const USERNAME_INVALID_DESCRIPTOR = msg({
	message: 'Use 1 to 32 letters (A to Z), digits or _, without fluxer, and not everyone or here.',
	comment:
		'Under the username field of an agent’s or a Steward’s bot when the server wouldn’t take what was typed. Keep fluxer, everyone and here as they are: the server refuses those words.',
});
export const USERNAME_NEEDED_DESCRIPTOR = msg({
	message: 'This name gives no username. Type one for its bot.',
	comment:
		'Under the username field of a new agent’s or Steward’s bot when its name isn’t a username already, with spaces, - and . as _: a name in Chinese, say, or with emoji or other symbols. Nothing is made from such a name.',
});
export const USERNAME_REFUSED_DESCRIPTOR = msg({
	message: 'The server didn’t take the username {username}: {reason}',
	comment:
		'Under the username field of an agent’s or a Steward’s bot, or where an agent moved from when that field is gone, when the server refused the username, for example after five changes in three hours. {username} is the username refused; {reason} is the server’s reason.',
});
export const NAME_OR_USERNAME_REFUSED_DESCRIPTOR = msg({
	message: 'The server didn’t take the name or the username {username}: {reason}',
	comment:
		'Under the username field of a new agent’s or Steward’s bot when the server blocked what made the bot: it answers a blocked name and a blocked username alike, so this names both. {username} is the username sent; {reason} is the server’s reason.',
});
export const BOT_NAMES_READ_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t read its bot’s username: {reason}',
	comment:
		'Under the username field in an agent’s edit when the server couldn’t say the bot’s username, next to a Try again button. {reason} is the error.',
});
export const NICKNAME_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t give its bot {name} as its nickname in its community: {reason}',
	comment:
		'Under the agent’s name in its edit, under “{name} is set up.” once Create an Agent has finished, or where an agent moved from, when giving its bot the agent’s name as its nickname in the community failed. {name} is the agent’s name, {reason} the server’s reason.',
});
export const AGENT_PLUGIN_WILL_INSTALL_DESCRIPTOR = msg({
	message:
		'The Discord channel plugin will be installed in this config and turned on for the agent’s main folder only.',
	comment: 'Tells the user that creating the agent installs Claude Code’s Discord channel plugin.',
});
export const MAIN_FOLDER_DESCRIPTOR = msg({
	message: 'Main folder',
	comment: 'Heading of the field in Create an Agent where the user picks the folder the agent works in.',
});
export const MAIN_FOLDER_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'The agent works in this folder, inside workspace/ in your SoloCrew folder. An existing folder keeps what’s in it.',
	comment:
		'Explains the main folder field of Create an Agent; the folder’s full path follows. workspace/ is a folder name; keep it as is.',
});
export const NEW_FOLDER_DESCRIPTOR = msg({
	message: 'New folder: {folder}',
	comment:
		'Option in Create an Agent that makes a new main folder, named after the agent or at the path typed in the Search or make a folder field. {folder} is its path, such as workspace/Writer/.',
});
export const SEARCH_OR_MAKE_FOLDER_DESCRIPTOR = msg({
	message: 'Search or make a folder',
	comment:
		'Label of the field under Create an Agent’s main folder that filters the folders listed, and where a path typed that isn’t there is offered as a new folder.',
});
export const NO_FOLDER_MATCHES_DESCRIPTOR = msg({
	message: 'No folder in workspace/ matches.',
	comment:
		'Under the folder list in Create an Agent when no folder’s path holds what was typed in the Search or make a folder field, and what was typed isn’t a path a new folder can have. workspace/ is a folder name; keep it as is.',
});
export const FOLDERS_TRUNCATED_DESCRIPTOR = msg({
	message: 'Not every folder is listed. Type more to narrow the list, or choose the folder yourself.',
	comment: 'Shown under the folder list in Create an Agent when there are too many folders to list them all.',
});
export const STATE_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t read SoloCrew’s settings on this Mac.',
	comment: 'Shown in Create an Agent when the Mac app couldn’t give its SoloCrew settings, next to a Try again button.',
});
export const FOLDERS_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t list the folders in workspace/.',
	comment:
		'Shown in Create an Agent when the Mac app couldn’t list the folders under workspace/, next to a Try again button.',
});
export const CHOOSE_FOLDER_DESCRIPTOR = msg({
	message: 'Choose a folder…',
	comment: 'Button in Create an Agent that opens a folder picker for the agent’s main folder.',
});
export const EXTRA_FOLDERS_DESCRIPTOR = msg({
	message: 'Extra folders',
	comment: 'Heading of the field in Create an Agent where the user adds more folders the agent may work in.',
});
export const EXTRA_FOLDERS_DESCRIPTION_DESCRIPTOR = msg({
	message: 'Optional: other folders on this Mac the agent can work in too.',
	comment: 'Explains the extra folders field of Create an Agent.',
});
export const ADD_FOLDER_DESCRIPTOR = msg({
	message: 'Add a folder…',
	comment: 'Button in Create an Agent that opens a folder picker to add an extra folder.',
});
export const REMOVE_FOLDER_DESCRIPTOR = msg({
	message: 'Remove',
	comment: 'Button in Create an Agent that removes an extra folder from the list.',
});
export const REMOVE_FOLDER_LABEL_DESCRIPTOR = msg({
	message: 'Remove {folder}',
	comment:
		'Accessible label of the Remove button next to an extra folder in Create an Agent. {folder} is the folder’s path.',
});
export const COMMUNITY_NOT_ALLOWED_DESCRIPTOR = msg({
	message: 'You can no longer create an agent in this community, which takes these permissions: {permissions}.',
	comment:
		'Under the community field of Create an Agent, when the user lost the permissions to add the bot or make its channel in the community a failed try used. {permissions} lists the permissions’ names as the permission settings show them.',
});
export const AGENT_COMMUNITY_NOT_ALLOWED_DESCRIPTOR = msg({
	message:
		'{name} already has its channel in this community, where you can no longer create an agent, so it can’t be finished. That takes these permissions: {permissions}.',
	comment:
		'Under the community field of Create an Agent, when the agent being finished has its channel in a community where the user lost the permissions to add bots or make channels. {name} is the agent’s name; {permissions} lists the permissions’ names as the permission settings show them.',
});
export const AGENT_COMMUNITY_FIXED_DESCRIPTOR = msg({
	message: '{name} already has its channel in this community, so it stays there.',
	comment:
		'Under the community field of Create an Agent, when the agent being finished already has its channel in another community than the one picked, and under the community of an agent being edited. {name} is the agent’s name.',
});
export const DEVICE_DESCRIPTOR = msg({
	message: 'Device',
	comment:
		'The field at the top of Create an Agent for the computer the agent runs on, also shown with an agent being edited and on the Agents tab.',
});
export const THIS_MAC_DESCRIPTOR = msg({
	message: 'This Mac',
	comment:
		'The device an agent runs on when it runs on the Mac showing this, in Create an Agent and on the Agents tab.',
});
export const CHAT_MODE_DESCRIPTOR = msg({
	message: 'Chat mode',
	comment:
		'Heading of the field in Create an Agent where the user chooses how the agent chats in its channel: directly, with a thread for each message, or in a forum.',
});
export const CHAT_MODE_DIRECT_DESCRIPTOR = msg({
	message: 'Direct',
	comment: 'Chat mode option in Create an Agent: the agent replies right in its channel.',
});
export const CHAT_MODE_DIRECT_DESCRIPTION_DESCRIPTOR = msg({
	message: 'Replies right in its channel.',
	comment: 'Under the Direct chat mode option in Create an Agent.',
});
export const CHAT_MODE_THREAD_DESCRIPTOR = msg({
	message: 'A thread for each message',
	comment:
		'Chat mode option in Create an Agent: the agent starts a thread on each message in its channel and answers there.',
});
export const CHAT_MODE_THREAD_DESCRIPTION_DESCRIPTOR = msg({
	message: 'Starts a thread on each message in its channel and answers there.',
	comment: 'Under the A thread for each message chat mode option in Create an Agent.',
});
export const CHAT_MODE_FORUM_DESCRIPTOR = msg({
	message: 'Forum',
	context: 'solocrew-chat-mode',
	comment: 'Chat mode option in Create an Agent: the agent’s channel is a forum, where each piece of work is a post.',
});
export const CHAT_MODE_FORUM_DESCRIPTION_DESCRIPTOR = msg({
	message: 'Its channel is a forum: one post per piece of work, easy to find again.',
	comment: 'Under the Forum chat mode option in Create an Agent.',
});
export const CHANNEL_KIND_FIXED_DESCRIPTOR = msg({
	message: 'Its channel is made already, and a channel can’t change between a text channel and a forum.',
	comment:
		'Under a chat mode option Create an Agent or an agent’s edit can’t offer, and under the chat mode field while such a mode is chosen: the agent’s channel is made already, as a text channel or as a forum.',
});
export const MODEL_DESCRIPTOR = msg({
	message: 'Model',
	comment: 'Label of the field in Create an Agent where the user chooses the Claude model the agent runs on.',
});
export const MODEL_DEFAULT_DESCRIPTOR = msg({
	message: 'Default',
	context: 'solocrew-model',
	comment: 'Model option in Create an Agent: no model is set for the agent, so it uses its Claude config’s own model.',
});
export const MODEL_DESCRIPTION_DESCRIPTOR = msg({
	message: 'Default uses the Claude config’s own model. The others are always their latest version.',
	comment:
		'Under the model field in Create an Agent. Default is the first option; the others are the Claude models Opus, Sonnet, Haiku and Fable.',
});
export const FABLE_INCLUDED_DESCRIPTOR = msg({
	message: 'Fable is included in this plan, up to half of the weekly limit.',
	comment:
		'Under the model field in Create an Agent when the chosen Claude config’s plan counts the Fable model toward the plan, up to half of its weekly usage limit. Fable is a model name.',
});
export const FABLE_EXTRA_USAGE_DESCRIPTOR = msg({
	message: 'This account’s plan may bill Fable as extra usage, so it can’t be chosen.',
	comment:
		'Under the model field in Create an Agent when the chosen Claude config is signed in on a plan that bills the Fable model as extra usage, may (a Team or Enterprise seat), or can’t be named; the Fable option is unavailable. Fable is a model name.',
});
export const FABLE_SIGN_IN_DESCRIPTOR = msg({
	message: 'Sign in to check whether this plan includes Fable.',
	comment:
		'Under the model field in Create an Agent while the chosen Claude config isn’t signed in, so its plan isn’t known; the Fable option is unavailable until then. Fable is a model name.',
});
export const EFFORT_DESCRIPTOR = msg({
	message: 'Effort',
	comment:
		'Label of the field in Create an Agent where the user chooses how hard the agent thinks, Claude Code’s effort level.',
});
export const EFFORT_DESCRIPTION_DESCRIPTOR = msg({
	message: 'A model that doesn’t support a level uses its highest one.',
	comment: 'Under the effort field in Create an Agent, whose levels are low, medium, high, xhigh and max.',
});
export const NEW_FOLDER_UNUSABLE_DESCRIPTOR = msg({
	message: 'A new folder can’t be named after this agent. Choose a folder for it.',
	comment:
		'Under the main folder field in Create an Agent when the agent’s name has a / or starts with a period, so no folder can be made with it.',
});
export const CREATING_AGENT_DESCRIPTOR = msg({
	message: 'Creating {name}…',
	comment: 'Shown while the agent’s bot and channel are made and it starts. {name} is the agent’s name.',
});
export const CREATE_ANOTHER_AGENT_DESCRIPTOR = msg({
	message: 'Create a different agent',
	comment:
		'Button under a failed Create an Agent setup that starts the flow afresh. The agent that failed stays unfinished, to be finished later by asking for its name again.',
});
export const AGENT_CREATED_DESCRIPTOR = msg({
	message: '{name} is set up.',
	comment:
		'Shown when Create an Agent has finished, above the agent’s status and the button that opens its channel. {name} is the agent’s name.',
});
export const AGENTS_TAB_DESCRIPTOR = msg({
	message: 'Agents',
	comment: 'Tab in SoloCrew settings that lists the agents made on this Mac.',
});
export const NO_AGENTS_DESCRIPTOR = msg({
	message: 'No agents yet. Make one with Create an Agent in the add-a-community menu.',
	comment: 'Shown on the Agents tab of SoloCrew settings before any agent is made.',
});
export const NO_AGENTS_YET_DESCRIPTOR = msg({
	message: 'No agents yet.',
	comment:
		'Shown on the Agents tab of SoloCrew settings before any agent is made, on a server that hides the add-a-community menu where Create an Agent is.',
});
export const AGENT_PROBLEM_NOT_SET_UP_DESCRIPTOR = msg({
	message: '{name} isn’t fully set up. Create an Agent with the same name to finish it.',
	comment:
		'Why an agent didn’t start: its setup stopped part way. {name} is the agent’s name; Create an Agent is the add-a-community dialog’s option.',
});
export const AGENT_PROBLEM_NOT_SIGNED_IN_DESCRIPTOR = msg({
	message: '{name}’s Claude config isn’t signed in. Sign it in from Terminal, then start it again:',
	comment: 'Why an agent didn’t start; the command that signs its config in follows. {name} is the agent’s name.',
});
export const AGENT_PROBLEM_TMUX_DESCRIPTOR = msg({
	message: 'tmux couldn’t open {name}’s window.',
	comment: 'Why an agent didn’t start. {name} is the agent’s name.',
});
export const AGENT_PROBLEM_WINDOW_TAKEN_DESCRIPTOR = msg({
	message:
		'A tmux window called {name} is already open in its session and isn’t this agent’s, so it’s left alone. Close or rename it, then start the agent.',
	comment: 'Why an agent didn’t start: another tmux window has its name. {name} is the agent’s name.',
});
export const AGENT_PROBLEM_START_ERROR_DESCRIPTOR = msg({
	message: '{name} couldn’t start: {reason}',
	comment:
		'Why an agent didn’t start: something failed before its window opened. {name} is the agent’s name, {reason} the error, in English.',
});
export const AGENT_OWNED_ELSEWHERE_DESCRIPTOR = msg({
	message: '{name} belongs to {owner} on {server} and only listens to that account.',
	comment:
		'Shown on the Agents tab when the signed-in account isn’t the agent’s owner. {name} is the agent’s name, {owner} an account name, {server} a host name.',
});
export const AGENT_RESTART_TO_APPLY_DESCRIPTOR = msg({
	message: 'Restart {name} for this to take effect.',
	comment:
		'Shown on the Agents tab after changing an agent’s permission choice, or saving an edit of its settings, while it runs. {name} is the agent’s name.',
});
export const EDIT_AGENT_DESCRIPTOR = msg({
	message: 'Edit',
	context: 'solocrew-agent',
	comment: 'Button on the Agents tab of SoloCrew settings that opens the form to change an agent’s settings.',
});
export const MAIN_FOLDER_GONE_DESCRIPTOR = msg({
	message: '{folder} isn’t a folder in workspace/ any more. Choose another one.',
	comment:
		'Under the main folder field when editing an agent whose main folder was removed, or isn’t inside workspace/ any more. {folder} is its path; workspace/ is a folder name: keep it as is.',
});
export const SAVE_AGENT_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t save {name}: {reason}',
	comment:
		'Above the Save button when editing an agent, when the Mac app refused the save. {name} is the agent’s name, {reason} the error, in English.',
});
export const MOVE_TO_FORUM_NOTE_DESCRIPTOR = msg({
	message:
		'Saving makes a forum called {channel} in {crew}. {name} moves there and restarts. The old channel and its messages stay, renamed {oldName}.',
	comment:
		'Under the chat mode field when editing an agent whose channel is a text channel, once Forum is chosen: what Save will do. {channel} is the new forum’s name, the old channel’s; {crew} the name of the community it is made in; {name} the agent’s name; {oldName} the name the old channel gets.',
});
export const MOVING_TO_FORUM_DESCRIPTOR = msg({
	message: 'Moving {name} to a forum…',
	comment:
		'Above the Save button when editing an agent, while it moves from its text channel to a new forum. {name} is the agent’s name.',
});
export const MOVE_TO_FORUM_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t move {name} to a forum: {reason}',
	comment:
		'Above the Try again button when editing an agent, when its move from its text channel to a new forum stopped part way; Try again continues it. {name} is the agent’s name, {reason} the error, in English.',
});
export const MOVE_TO_FORUM_AUDIENCE_DESCRIPTOR = msg({
	message:
		'The forum gets a new agent’s permissions at the top of {crew}, not the old channel’s own permissions or category, so more people may see it.',
	comment:
		'Under the chat mode field when editing an agent whose text channel has permissions or a category of its own, once Forum is chosen: the new forum won’t have them. {crew} is the name of the community it is made in.',
});
export const OLD_CHANNEL_RENAME_FAILED_DESCRIPTOR = msg({
	message: '{name} moved to its forum, but its old channel couldn’t be renamed {oldName}: {reason}',
	comment:
		'On the Agents tab, when an agent moved from its text channel to a new forum but its old channel couldn’t be renamed. {name} is the agent’s name, {oldName} the name the old channel should get, {reason} the error, in English.',
});
export const OLD_CHANNEL_OVERWRITE_FAILED_DESCRIPTOR = msg({
	message:
		'{name} moved to its forum, but its old channel still has its bot’s own permissions, so the phone may open that channel for it: {reason}',
	comment:
		'On the Agents tab, when an agent moved from its text channel to a new forum and its old channel was renamed, but the permissions given to the agent’s bot there couldn’t be removed; the phone app picks an agent’s channel by them. {name} is the agent’s name, {reason} the error, in English.',
});
export const RENAME_AGAIN_DESCRIPTOR = msg({
	message: 'Rename again',
	comment: 'Button on the Agents tab that tries again to rename an agent’s old channel after its move to a forum.',
});
export const AGENT_MOVED_DESCRIPTOR = msg({
	message: '{name} moved to another channel.',
	comment:
		'On the Agent tab of a channel’s settings, above the agent’s status, once the agent of that channel moved to a forum from there; that status has a button that opens its new channel. {name} is the agent’s name.',
});
export const AGENT_ANSWER_IN_WINDOW_DESCRIPTOR = msg({
	message: 'No direct message? Answer in {name}’s window instead: the command above opens it.',
	comment:
		'On the Agents tab, under the note about permission requests by direct message; points to the tmux attach command shown above. {name} is the agent’s name.',
});
export const DEVICES_TAB_DESCRIPTOR = msg({
	message: 'Devices',
	comment: 'Tab in SoloCrew settings that lists the other Macs this Mac reaches over SSH.',
});
export const DEVICES_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'Other Macs this Mac reaches over SSH through Tailscale. Each needs Tailscale, signed in to the same tailnet, and Remote Login turned on; SoloCrew installs nothing there.',
	comment:
		'Explains devices on the Devices tab of SoloCrew settings. A tailnet is the user’s Tailscale network. Remote Login is the macOS setting that lets other computers sign in over SSH; use the name macOS shows in your language.',
});
export const NO_DEVICES_DESCRIPTOR = msg({
	message: 'No devices yet.',
	comment: 'Shown on the Devices tab of SoloCrew settings before any Mac is added.',
});
export const ADD_DEVICE_DESCRIPTOR = msg({
	message: 'Add a Device',
	comment:
		'Option in the add-a-community dialog on the Mac, the title of its view, and the button on the Devices tab of SoloCrew settings, all of which add another Mac this one reaches over SSH.',
});
export const DEVICE_CHECKING_DESCRIPTOR = msg({
	message: 'Checking…',
	comment: 'Status of a device on the Devices tab while SoloCrew checks whether this Mac can reach it.',
});
export const DEVICE_REACHABLE_DESCRIPTOR = msg({
	message: 'Reachable',
	comment: 'Status of a device on the Devices tab: this Mac can sign in to it with its key right now.',
});
export const DEVICE_REMOTE_LOGIN_OFF_DESCRIPTOR = msg({
	message: 'Remote Login is off. Turn it on in System Settings → General → Sharing → Remote Login.',
	comment:
		'Status of a device on the Devices tab: the Mac refuses SSH connections. The path names the macOS settings; use the names macOS shows in your language.',
});
export const DEVICE_DENIED_DESCRIPTOR = msg({
	message: 'It no longer takes this Mac’s key. Remove it and add it again.',
	comment: 'Status of a device on the Devices tab: it refused the key this Mac signs in with.',
});
export const DEVICE_HOST_KEY_CHANGED_DESCRIPTOR = msg({
	message:
		'It doesn’t show the host key recorded when it was added, so this Mac won’t connect. That happens when macOS was reinstalled on it, or when its Tailscale name now belongs to another Mac. Only if you know why, remove it and add it again.',
	comment:
		'Status of a device on the Devices tab: the key that identifies the Mac isn’t the one recorded when it was added, which can mean another computer answers in its place.',
});
export const DEVICE_CHECK_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t check',
	comment: 'Status of a device on the Devices tab when checking it failed for another reason.',
});
export const DEVICE_GIT_MISSING_DESCRIPTOR = msg({
	message:
		'git isn’t installed on {name}, so its SoloCrew folder has no history yet. Creating an agent or a Steward there offers to install it.',
	comment:
		'Shown for a device on the Devices tab when git is missing there. {name} is the Mac’s name; git is a program’s name, keep it as it is.',
});
export const DEVICE_GIT_FAILED_DESCRIPTOR = msg({
	message: 'The SoloCrew folder on {name} has no history: {reason}',
	comment:
		'Shown for a device on the Devices tab when SoloCrew couldn’t keep its SoloCrew folder’s git history. {name} is the Mac’s name; {reason} is why, in English.',
});
export const DEVICE_OFFLINE_DESCRIPTOR = msg({
	message: '{name} is offline right now: it may be asleep, shut down or not connected to Tailscale.',
	comment:
		'Why this Mac can’t reach another Mac, on the Devices tab, in the Device field and wherever SoloCrew says why, when Tailscale on this Mac doesn’t say when it last saw it. {name} is that Mac’s name.',
});
export const DEVICE_OFFLINE_SEEN_DESCRIPTOR = msg({
	message: '{name} is offline right now: it may be asleep, shut down or not connected to Tailscale. Last seen {time}.',
	comment:
		'As the message without “Last seen”, when Tailscale on this Mac says when it last saw that Mac. {name} is that Mac’s name; {time} says when, such as 5 minutes ago.',
});
export const DEVICE_TAILSCALE_OFF_DESCRIPTOR = msg({
	message: 'Tailscale isn’t connected on this Mac. Connect it, then try again.',
	comment:
		'Why this Mac can’t reach another Mac, or add one, while Tailscale isn’t running or connected here; on the Devices tab, in Add a Device, in the Device field and wherever SoloCrew says why a Mac is out of reach.',
});
export const DEVICE_SLEEPS_DESCRIPTOR = msg({
	message:
		'{name} goes to sleep after {minutes, plural, one {# minute} other {# minutes}} without use. While it sleeps, its agents don’t answer.',
	comment:
		'On the Devices tab, under a Mac that goes to sleep by itself while it’s on power. {name} is that Mac’s name; {minutes} is a number of minutes.',
});
export const KEEP_AWAKE_DESCRIPTOR = msg({
	message: 'Keep it awake',
	comment:
		'Button on the Devices tab under a Mac that goes to sleep by itself, and in the dialog it opens: it keeps that Mac from going to sleep by itself while it’s on power.',
});
export const KEEP_AWAKE_TITLE_DESCRIPTOR = msg({
	message: 'Keep {device} awake?',
	comment:
		'Title of the dialog that asks for the password before keeping another Mac from going to sleep by itself. {device} is that Mac’s name.',
});
export const KEEP_AWAKE_PASSWORD_DESCRIPTOR = msg({
	message:
		'Enter the password of the account this Mac uses on {device}: only an administrator can change when it goes to sleep. It’s used for this change only and isn’t kept.',
	comment:
		'Body of the dialog that asks for the password before keeping another Mac from going to sleep by itself; the password field follows. {device} is that Mac’s name.',
});
export const KEEP_AWAKE_DONE_DESCRIPTOR = msg({
	message: '{device} no longer goes to sleep by itself while it’s plugged in.',
	comment:
		'On the Devices tab once another Mac no longer goes to sleep by itself after a while without use when it’s on power. It still sleeps on battery, and a laptop still sleeps when its lid is closed. {device} is that Mac’s name.',
});
export const KEEP_AWAKE_NOT_ADMIN_DESCRIPTOR = msg({
	message:
		'The account this Mac uses on {device} isn’t an administrator there, so it can’t keep {device} awake. Make it one in System Settings → Users & Groups on {device}, then try again.',
	comment:
		'On the Devices tab when keeping another Mac awake stopped, before asking anything, because the account isn’t an administrator there. {device} is that Mac’s name; the path names the macOS settings; use the names macOS shows in your language.',
});
export const KEEP_AWAKE_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t keep {device} awake: {reason}',
	comment:
		'On the Devices tab when keeping another Mac from going to sleep by itself failed. {device} is that Mac’s name; {reason} is the error, in English.',
});
export const KEEP_AWAKE_UNCONFIRMED_DESCRIPTOR = msg({
	message:
		'Couldn’t confirm that {device} took the change: its answer didn’t come back. Check again to read its setting.',
	comment:
		'On the Devices tab when keeping another Mac from going to sleep by itself may have worked there but its answer was lost on the way, until its setting is read again; the Check again button it names follows. {device} is that Mac’s name.',
});
export const KEEP_AWAKE_UNREACHABLE_DESCRIPTOR = msg({
	message: 'Couldn’t reach {device}, so nothing changed there. Try again.',
	comment:
		'On the Devices tab when keeping another Mac from going to sleep by itself didn’t run there, as this Mac couldn’t reach that Mac or sign in to it, so its setting is as it was; SoloCrew checks that Mac again meanwhile and says why. {device} is that Mac’s name.',
});
export const DEVICE_AUTO_LOGIN_OFF_DESCRIPTOR = msg({
	message:
		'After a restart, {name}’s agents come back once {user} logs in there. To have them come back by themselves, turn on automatic login for {user} in System Settings → Users & Groups.',
	comment:
		'Reminder on the Devices tab under a Mac where the account this Mac uses there doesn’t log in by itself after a restart. {name} is that Mac’s name, {user} that account, the one its agents run as, so another account logging in doesn’t bring them back; the path names the macOS settings; use the names macOS shows in your language.',
});
export const DEVICE_FILEVAULT_DESCRIPTOR = msg({
	message:
		'FileVault is on, so {name} can’t log in by itself: after a restart, {user} has to log in there before its agents come back.',
	comment:
		'Reminder on the Devices tab under a Mac with FileVault on, which keeps its account from logging in by itself after a restart. {name} is that Mac’s name, {user} the account this Mac uses there, the one its agents run as; FileVault is macOS’s disk encryption, named as macOS names it.',
});
export const DEVICE_HOST_KEY_DESCRIPTOR = msg({
	message: 'Host key',
	comment:
		'Label above a device’s SSH host key fingerprint on the Devices tab of SoloCrew settings: the one recorded when the Mac was added, shown for reference. Use the words for host key that the status saying it changed uses.',
});
export const REMOVE_DEVICE_DESCRIPTOR = msg({
	message: 'Remove',
	comment: 'Button next to a device on the Devices tab of SoloCrew settings, and in its confirmation, that removes it.',
});
export const REMOVE_DEVICE_LABEL_DESCRIPTOR = msg({
	message: 'Remove {name}',
	comment:
		'Accessible label of the Remove button next to a device on the Devices tab of SoloCrew settings. {name} is the Mac’s name.',
});
export const REMOVE_DEVICE_TITLE_DESCRIPTOR = msg({
	message: 'Remove {name}?',
	comment: 'Title of the confirmation before removing a device. {name} is the Mac’s name.',
});
export const REMOVE_DEVICE_BODY_DESCRIPTOR = msg({
	message:
		'This Mac takes its key off {name} when it can reach it, then forgets it; adding it again takes its password. Any agents on {name} keep running there, and their data stays.',
	comment: 'Body of the confirmation before removing a device. {name} is the Mac’s name.',
});
export const DEVICE_REMOVED_DESCRIPTOR = msg({
	message: '{name} is removed.',
	comment: 'Shown on the Devices tab after a device was removed. {name} is the Mac’s name.',
});
export const REMOVE_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t remove {name}: {reason}',
	comment:
		'Shown on the Devices tab when removing a device failed. {name} is the Mac’s name, {reason} the error, in English.',
});
export const KEY_LEFT_OFFLINE_DESCRIPTOR = msg({
	message:
		'{name} couldn’t be reached to take this Mac’s key off it, so its line may stay in ~/.ssh/authorized_keys there, ending in solocrew@ and this Mac’s host name. The line opens nothing, since this Mac deleted the private key.',
	comment:
		'Shown after removing a device, or after adding one failed, when the Mac couldn’t be reached to take this Mac’s public key off it. {name} is the Mac’s name; ~/.ssh/authorized_keys is a file path and solocrew@ literal text: keep both as they are.',
});
export const KEY_LEFT_DESCRIPTOR = msg({
	message:
		'This Mac couldn’t take its key off {name}, so its line may stay in ~/.ssh/authorized_keys there, ending in solocrew@ and this Mac’s host name. The line opens nothing, since this Mac deleted the private key.',
	comment:
		'Shown after removing a device, or after adding one failed, when taking this Mac’s public key off it failed; the reason follows. {name} is the Mac’s name; ~/.ssh/authorized_keys is a file path and solocrew@ literal text: keep both as they are.',
});
export const FINDING_MACS_DESCRIPTOR = msg({
	message: 'Looking for Macs on your tailnet…',
	comment:
		'Shown in Add a Device while SoloCrew asks Tailscale for the Macs on the user’s tailnet, the user’s Tailscale network.',
});
export const LOOK_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t look for Macs: {reason}',
	comment:
		'Shown in Add a Device when the Mac app couldn’t ask Tailscale for the Macs. {reason} is the error, in English.',
});
export const TAILSCALE_MISSING_DESCRIPTOR = msg({
	message:
		'SoloCrew finds your other Macs through Tailscale, which isn’t on this Mac. Install it from tailscale.com/download on this Mac and the other one, sign in to the same tailnet on both, then look again. Agents on this Mac work without it.',
	comment: 'Shown in Add a Device when this Mac has no Tailscale. A tailnet is the user’s Tailscale network.',
});
export const TAILSCALE_OFF_DESCRIPTOR = msg({
	message:
		'Tailscale isn’t connected on this Mac. Open Tailscale and connect it, then look again. Agents on this Mac work without it.',
	comment: 'Shown in Add a Device when Tailscale is installed but isn’t running or connected.',
});
export const NO_MACS_DESCRIPTOR = msg({
	message:
		'No other Mac is on your tailnet. Install Tailscale on the other Mac and sign in to the same tailnet, then look again.',
	comment: 'Shown in Add a Device when Tailscale lists no other Mac. A tailnet is the user’s Tailscale network.',
});
export const LOOK_AGAIN_DESCRIPTOR = msg({
	message: 'Look again',
	comment: 'Button in Add a Device that asks Tailscale for the Macs on the tailnet again.',
});
export const CHOOSE_MAC_DESCRIPTOR = msg({
	message: 'Choose the Mac to add.',
	comment: 'Introduction of the list of Macs in Add a Device, and that list’s accessible label.',
});
export const MAC_ALREADY_ADDED_DESCRIPTOR = msg({
	message: 'Already added',
	comment: 'Next to a Mac in Add a Device’s list that is a device already, which can’t be chosen.',
});
export const DEVICE_ACCOUNT_DESCRIPTOR = msg({
	message: 'Account name on {name}',
	comment: 'Label of the account name field in Add a Device. {name} is the Mac’s name.',
});
export const DEVICE_ACCOUNT_INVALID_DESCRIPTOR = msg({
	message: 'Use letters, digits, periods, underscores and hyphens, not starting with a hyphen.',
	comment: 'Under the account name field in Add a Device when the name has other characters.',
});
export const DEVICE_PASSWORD_NOTE_DESCRIPTOR = msg({
	message:
		'SoloCrew signs in to {name} once with the account below, to add this Mac’s key there. It forgets the password right after, so each try asks for it again. Remote Login has to be on there: System Settings → General → Sharing → Remote Login.',
	comment:
		'Under the account and password fields in Add a Device. {name} is the Mac’s name; the path names the macOS settings where Remote Login is; use the names macOS shows in your language.',
});
export const ADD_DESCRIPTOR = msg({
	message: 'Add',
	comment: 'Button in Add a Device that signs in to the chosen Mac once and adds this Mac’s key there.',
});
export const DEVICE_ADDED_DESCRIPTOR = msg({
	message:
		'{name} is added. From now on, this Mac uses its own key to connect to it, so you won’t need the password again.',
	comment:
		'Shown alone when Add a Device succeeded, above its Done button. {name} is the Mac’s name; the password is that of the account on {name}, typed in the form.',
});
export const DEVICE_ALREADY_ADDED_DESCRIPTOR = msg({
	message: '{name} is already added.',
	comment: 'Shown when Add a Device was asked for a Mac that is a device already. {name} is the Mac’s name.',
});
export const PAIR_REMOTE_LOGIN_OFF_DESCRIPTOR = msg({
	message:
		'Remote Login is off on {name}. Turn it on in System Settings → General → Sharing → Remote Login, then try again.',
	comment:
		'Why Add a Device failed: the Mac refused the connection. {name} is the Mac’s name; the path names the macOS settings; use the names macOS shows in your language.',
});
export const PAIR_DENIED_DESCRIPTOR = msg({
	message: '{name} didn’t take that account name and password.',
	comment: 'Why Add a Device failed: wrong account name or password. {name} is the Mac’s name.',
});
export const PAIR_OFFLINE_DESCRIPTOR = msg({
	message:
		'Couldn’t reach {name}. Make sure it’s awake and on Tailscale, and that Tailscale is connected on this Mac, then try again.',
	comment: 'Why Add a Device failed. {name} is the Mac’s name.',
});
export const PAIR_KEY_REFUSED_DESCRIPTOR = msg({
	message:
		'{name} took the password but not this Mac’s key, so it isn’t added. It does that when others can write to that account’s home folder or its ~/.ssh folder there.',
	comment:
		'Why Add a Device failed: the Mac’s SSH server refused the new key. {name} is the Mac’s name; ~/.ssh is a folder name: keep it as it is.',
});
export const PAIR_HOST_KEY_CHANGED_DESCRIPTOR = msg({
	message:
		'{name} showed another host key while it was being added, so it isn’t added. Try again; if this keeps happening, another computer may be answering in its place.',
	comment:
		'Why Add a Device failed: the key that identifies the Mac changed between two connections. {name} is the Mac’s name.',
});
export const PAIR_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t add {name}.',
	comment: 'Why Add a Device failed, when no other message fits; the reason follows. {name} is the Mac’s name.',
});
export const ADDING_DEVICE_DESCRIPTOR = msg({
	message: 'Adding {name}… This can take up to a minute.',
	comment:
		'Shown in Add a Device while this Mac signs in to the chosen Mac and adds its key there. {name} is the Mac’s name.',
});
export const DEVICE_PASSWORD_DESCRIPTOR = msg({
	message: 'Password on {name}',
	comment:
		'Label of the password field in Add a Device, and in the dialog before installing Homebrew on, or keeping awake, another Mac: the password of that account on the other Mac. {name} is the Mac’s name.',
});
export const ALL_MACS_ADDED_DESCRIPTOR = msg({
	message:
		'Every other Mac on your tailnet is already added. To add another, install Tailscale on it and sign in to the same tailnet, then look again.',
	comment:
		'Shown in Add a Device when every other Mac Tailscale lists is a device already. A tailnet is the user’s Tailscale network.',
});
export const PAIR_UNKNOWN_DESCRIPTOR = msg({
	message:
		'Couldn’t tell whether {name} was added. Look again to see: a Mac that was added is listed as Already added.',
	comment:
		'Shown in Add a Device when the call to the Mac app itself failed, which can happen after it recorded the Mac; the error follows. {name} is the Mac’s name; Already added is the label next to such a Mac in the list.',
});
export const DEVICE_FIELD_DESCRIPTION_DESCRIPTOR = msg({
	message: 'The Mac the agent runs on: this one, or a device this Mac reaches now. It stays there.',
	comment: 'Under the Device field of Create an Agent, which lists This Mac and the devices added on the Devices tab.',
});
export const DEVICE_UNAVAILABLE_DESCRIPTOR = msg({
	message: 'Unavailable: {reason}',
	comment:
		'Under a device in the Device field of Create an Agent when this Mac can’t reach it now, so it can’t be chosen. {reason} is its status, such as Offline.',
});
export const AGENT_DEVICE_FIXED_DESCRIPTOR = msg({
	message: '{name} already has its channel, so it stays on this device.',
	comment:
		'Under the Device field of Create an Agent when the agent being finished already has its channel. {name} is the agent’s name.',
});
export const DEVICE_GONE_DESCRIPTOR = msg({
	message: 'A device removed from this Mac',
	comment:
		'Shown as the device of an agent whose device was removed on the Devices tab; the agent may still run there.',
});
export const MISSING_TOOLS_ON_DEVICE_DESCRIPTOR = msg({
	message: 'Missing on {device}: {tools}.',
	comment:
		'Lists the command line tools an agent needs that another Mac lacks. {device} is that Mac’s name; {tools} is a list such as "tmux, claude".',
});
export const INSTALL_CLAUDE_ON_DEVICE_DESCRIPTOR = msg({
	message: 'Install Claude Code on {device}',
	comment:
		'Button that installs Claude Code on another Mac over SSH, after a confirmation. {device} is that Mac’s name.',
});
export const INSTALL_TMUX_ON_DEVICE_DESCRIPTOR = msg({
	message: 'Install tmux on {device}',
	comment:
		'Button that installs tmux with Homebrew on another Mac over SSH, after a confirmation. {device} is that Mac’s name.',
});
export const INSTALL_GIT_ON_DEVICE_DESCRIPTOR = msg({
	message: 'Install git on {device}',
	comment:
		'Button that installs git with Homebrew on another Mac over SSH, after a confirmation. {device} is that Mac’s name.',
});
export const INSTALL_CONFIRM_TITLE_DESCRIPTOR = msg({
	message: 'Install {tool} on {device}?',
	comment:
		'Title of the confirmation before installing a tool on another Mac. {tool} is Claude Code, tmux or git; {device} is that Mac’s name.',
});
export const INSTALL_CLAUDE_CONFIRM_DESCRIPTOR = msg({
	message:
		'This Mac downloads Anthropic’s installer for Claude Code (https://claude.ai/install.sh) on {device} and runs it there over SSH, as its account there. It can take a few minutes.',
	comment:
		'Body of the confirmation before installing Claude Code on another Mac. {device} is that Mac’s name. Keep the address as it is.',
});
export const INSTALL_TMUX_CONFIRM_DESCRIPTOR = msg({
	message: 'This Mac runs brew install tmux on {device} over SSH. It can take a few minutes.',
	comment:
		'Body of the confirmation before installing tmux with Homebrew on another Mac. {device} is that Mac’s name. Keep the command as it is.',
});
export const INSTALL_GIT_CONFIRM_DESCRIPTOR = msg({
	message: 'This Mac runs brew install git on {device} over SSH. It can take a few minutes.',
	comment:
		'Body of the confirmation before installing git with Homebrew on another Mac. {device} is that Mac’s name. Keep the command as it is.',
});
export const INSTALL_DESCRIPTOR = msg({
	message: 'Install',
	comment: 'Confirms installing Claude Code, tmux or git, or Homebrew and tmux, on another Mac.',
});
export const INSTALLING_ON_DEVICE_DESCRIPTOR = msg({
	message: 'Installing {tool} on {device}…',
	comment:
		'Shown while a tool is being installed on another Mac. {tool} is Claude Code, tmux or git; {device} is that Mac’s name.',
});
export const INSTALL_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t install {tool} on {device}: {reason}',
	comment:
		'Shown when installing a tool on another Mac failed. {tool} is Claude Code, tmux or git; {device} is that Mac’s name; {reason} is the installer’s last line, in English.',
});
export const INSTALL_HOMEBREW_ON_DEVICE_DESCRIPTOR = msg({
	message: 'Install Homebrew and tmux on {device}',
	comment:
		'Button that installs Homebrew, then tmux, on another Mac over SSH, after asking for the password of the account this Mac uses there. {device} is that Mac’s name.',
});
export const HOMEBREW_INSTALL_NOTE_DESCRIPTOR = msg({
	message:
		'Homebrew, which tmux is installed with, isn’t on {device}. This Mac can install Homebrew there, with Apple’s Command Line Tools if they’re missing, then tmux: it asks once for the password of the account it uses on {device}, for the steps that need an administrator, and can take several minutes.',
	comment:
		'Shown above the button that installs Homebrew and tmux on another Mac that lacks both. {device} is that Mac’s name; Command Line Tools is the name of Apple’s developer tools, keep it as Apple does in your language.',
});
export const GIT_MISSING_ON_DEVICE_DESCRIPTOR = msg({
	message:
		'git isn’t installed on {device}, so its SoloCrew folder has no history yet. Agents and its Steward start there without it.',
	comment:
		'Shown when checking another Mac finds no git there. {device} is that Mac’s name; git is a program’s name, keep it as it is.',
});
export const GIT_WITH_HOMEBREW_DESCRIPTOR = msg({
	message: 'Installing Homebrew on {device} also installs Apple’s Command Line Tools, which include git.',
	comment:
		'Shown under the line saying git is missing on another Mac that has no Homebrew either. {device} is that Mac’s name; Command Line Tools is the name of Apple’s developer tools, keep it as Apple does in your language.',
});
export const INSTALL_HOMEBREW_TITLE_DESCRIPTOR = msg({
	message: 'Install Homebrew and tmux on {device}?',
	comment:
		'Title of the dialog that asks for the password before installing Homebrew and tmux on another Mac. {device} is that Mac’s name.',
});
export const HOMEBREW_PASSWORD_DESCRIPTOR = msg({
	message:
		'Enter the password of the account this Mac uses on {device}, for the steps that need an administrator. It’s used for this install only and isn’t kept.',
	comment:
		'Body of the dialog that asks for the password before installing Homebrew and tmux on another Mac; the password field follows. {device} is that Mac’s name.',
});
export const HOMEBREW_WRONG_PASSWORD_DESCRIPTOR = msg({
	message: '{device} didn’t take that password. Try again.',
	comment:
		'In the dialog that asks for the password before installing Homebrew and tmux on another Mac, or before keeping it awake, when the password typed last didn’t work there, and under the install button, or on the Devices tab, until the next try. {device} is that Mac’s name.',
});
export const INSTALLING_HOMEBREW_ON_DEVICE_DESCRIPTOR = msg({
	message: 'Installing Homebrew and tmux on {device}… This can take several minutes.',
	comment: 'Shown while Homebrew and tmux are being installed on another Mac. {device} is that Mac’s name.',
});
export const HOMEBREW_NOT_ADMIN_DESCRIPTOR = msg({
	message:
		'The account this Mac uses on {device} isn’t an administrator there, so it can’t install Homebrew. Make it one in System Settings → Users & Groups on {device}, then try again.',
	comment:
		'Shown when installing Homebrew on another Mac stopped, before installing anything, because the account isn’t an administrator there. {device} is that Mac’s name; the path names the macOS settings; use the names macOS shows in your language.',
});
export const HOMEBREW_BUSY_DESCRIPTOR = msg({
	message:
		'Homebrew or tmux is still being installed on {device}, from an earlier try or another Mac. Check again in a few minutes.',
	comment:
		'Shown when installing Homebrew on another Mac didn’t start because an earlier install of Homebrew or tmux there hasn’t ended yet. {device} is that Mac’s name.',
});
export const HOMEBREW_TIMEOUT_DESCRIPTOR = msg({
	message:
		'Installing Homebrew and tmux on {device} didn’t finish within 30 minutes. It may still be running there: check again in a few minutes.',
	comment:
		'Shown when this Mac stopped waiting for the install of Homebrew and tmux on another Mac. {device} is that Mac’s name.',
});
export const HOMEBREW_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t install Homebrew and tmux on {device}. The last lines it printed:',
	comment:
		'Shown when Homebrew’s installer, its download or brew failed on another Mac; the last lines of their error output follow, in English. {device} is that Mac’s name.',
});
export const HOMEBREW_INSTALL_ERROR_DESCRIPTOR = msg({
	message: 'Couldn’t install Homebrew and tmux on {device}: {reason}',
	comment:
		'Shown when installing Homebrew and tmux on another Mac couldn’t reach it or start. {device} is that Mac’s name; {reason} is the error, in English.',
});
export const DEVICE_NOT_SIGNED_IN_DESCRIPTOR = msg({
	message:
		'This config isn’t signed in to Claude on {device}. Sign in with this command in this Mac’s Terminal, which opens {device} over SSH: sign in with this Mac’s browser, paste the code back, then check again:',
	comment: 'Shown above the command that signs a Claude Code config in on another Mac. {device} is that Mac’s name.',
});
export const DEVICE_CONFIG_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'A config on {device}. Choose one only agents use there: Claude Code run on {device} outside SoloCrew moves a config’s sign-in into that Mac’s keychain, where agents can’t read it.',
	comment:
		'Under the Claude config heading for an agent on another Mac. {device} is that Mac’s name; a keychain is where macOS keeps passwords.',
});
export const DEVICE_CONFIG_CHECK_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t check {device}: {reason}',
	comment:
		'Shown when checking a Claude config or a folder on another Mac for an agent failed. {device} is that Mac’s name; {reason} is the error, in English.',
});
export const DEVICE_CONFIGS_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t read the Claude configs on {device}: {reason}',
	comment:
		'Shown in place of the Claude config choice of an agent on another Mac when this Mac couldn’t ask that Mac. {device} is its name; {reason} is the error, in English.',
});
export const NEW_DEVICE_CONFIG_DESCRIPTOR = msg({
	message: 'New config on {device}…',
	comment:
		'Button under the Claude config choice of an agent on another Mac: it asks for a name, then makes a Claude config folder of that name on that Mac. {device} is that Mac’s name.',
});
export const NEW_DEVICE_CONFIG_TITLE_DESCRIPTOR = msg({
	message: 'New Claude config on {device}',
	comment: 'Title of the dialog that makes a Claude config on another Mac. {device} is that Mac’s name.',
});
export const NEW_DEVICE_CONFIG_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'This Mac makes a folder of this name in ~/SoloCrew/harness/claude on {device}, a Claude config only agents there use, and chooses it. Then sign it in with the command shown.',
	comment:
		'In the dialog that makes a Claude config on another Mac, above the name field. {device} is that Mac’s name; ~/SoloCrew/harness/claude is a path, keep it as it is.',
});
export const NEW_CONFIG_NAME_DESCRIPTOR = msg({
	message: 'Config name',
	comment: 'Label of the name field in the dialog that makes a Claude config on another Mac.',
});
export const NEW_CONFIG_NAME_RULE_DESCRIPTOR = msg({
	message:
		'Use 1 to 40 letters (A to Z), digits, - or _, not starting with -, and not steward, the SoloCrew folder’s own config.',
	comment:
		'Shown under the name typed for a new Claude config on another Mac when the Mac app doesn’t take it. Keep steward as it is: it is a folder’s name.',
});
export const NEW_CONFIG_MAKING_DESCRIPTOR = msg({
	message: 'Making {name} on {device}…',
	comment:
		'Shown under the Claude config choice of an agent on another Mac while a Claude config folder is made there. {name} is the config’s name, {device} that Mac’s.',
});
export const NEW_CONFIG_UNREACHABLE_DESCRIPTOR = msg({
	message: 'Couldn’t reach {device} to make {name}: {reason}',
	comment:
		'Shown under the Claude config choice of an agent on another Mac when this Mac couldn’t reach it to make a Claude config there. {name} is the config’s name, {device} that Mac’s; {reason} is the error, in English.',
});
export const NEW_CONFIG_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t make {name} on {device}: {reason}',
	comment:
		'Shown under the Claude config choice of an agent on another Mac when a Claude config folder couldn’t be made there. {name} is the config’s name, {device} that Mac’s; {reason} is the error, in English.',
});
export const NEW_CONFIG_EXISTS_DESCRIPTOR = msg({
	message: '{name} was already on {device}, so it’s chosen.',
	comment:
		'Shown under the Claude config choice of an agent on another Mac when the config the user asked to make was there already, and is now the one chosen. {name} is the config’s name, {device} that Mac’s.',
});
// fork: agents that run Antigravity, Grok or Codex through OpenAB.
export const RUNS_WITH_DESCRIPTOR = msg({
	message: 'Runs with',
	comment:
		'Heading of the Create an Agent field that chooses what runs the agent: Claude Code, or Antigravity, Grok or Codex through OpenAB. Those are product names, which stay as they are.',
});
export const RUNS_WITH_DEVICE_DESCRIPTOR = msg({
	message: 'Antigravity, Grok and Codex agents run on This Mac only, for now; on other Macs they come later.',
	comment:
		'Under the Runs with field of Create an Agent while another Mac is chosen as the device. Antigravity, Grok and Codex are product names; This Mac is the device option’s name.',
});
export const RUNS_WITH_CHIP_DESCRIPTOR = msg({
	message:
		'Antigravity, Grok and Codex agents need a Mac with Apple silicon: OpenAB, which runs them, has no build for this Mac’s chip.',
	comment:
		'Under the Runs with field of Create an Agent on an Intel Mac, which offers only Claude Code. Antigravity, Grok, Codex and OpenAB are product names; Apple silicon is Apple’s name for its chips, keep it as Apple does in your language.',
});
export const OPENAB_NOTE_DESCRIPTOR = msg({
	message:
		'It runs {harness} through OpenAB, which allows every tool the agent asks for without asking you: it never asks before acting.',
	comment:
		'Under the Runs with field of Create an Agent, and on the status of an agent that runs through OpenAB. {harness} is Antigravity, Grok or Codex; those and OpenAB are product names.',
});
export const ANTIGRAVITY_SESSIONS_NOTE_DESCRIPTOR = msg({
	message:
		'Running several conversations at once can get the Google account suspended, so keep the agents on one account to two conversations at once in total. This Mac may be able to keep only one Antigravity account signed in.',
	comment:
		'A warning under the Runs with field of Create an Agent, and on an Antigravity agent’s status. Antigravity is a product name.',
});
export const OPENAB_CONFIG_DESCRIPTOR = msg({
	message: '{harness} config',
	comment:
		'Heading of the config field of an agent that runs Antigravity, Grok or Codex, in Create an Agent and its edit. {harness} is that product’s name.',
});
export const OPENAB_CONFIG_DESCRIPTION_DESCRIPTOR = msg({
	message: 'One of the configs in harness/{folder} in the SoloCrew folder on This Mac, each signed in on its own.',
	comment:
		'Under the heading of the config field of an agent that runs Antigravity, Grok or Codex. Keep harness/{folder} as it is: it is a folder’s path, {folder} the platform’s ID (antigravity, grok or codex).',
});
export const NO_OPENAB_CONFIG_DESCRIPTOR = msg({
	message: 'No {harness} config on This Mac yet: make one with New config….',
	comment:
		'In the config field of an agent that runs Antigravity, Grok or Codex when this Mac has none of that platform’s configs. {harness} is the product’s name; New config… is the button’s label.',
});
export const OPENAB_CONFIGS_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t read This Mac’s configs: {reason}',
	comment:
		'In the config field of an agent that runs Antigravity, Grok or Codex when the Mac app couldn’t list its configs; Try again follows. {reason} is the error, in English.',
});
export const NEW_OPENAB_CONFIG_DESCRIPTOR = msg({
	message: 'New config…',
	comment:
		'Button under the config field of an agent that runs Antigravity, Grok or Codex: it asks for a name, then makes a config of that name on this Mac.',
});
export const NEW_OPENAB_CONFIG_TITLE_DESCRIPTOR = msg({
	message: 'New {harness} config on This Mac',
	comment:
		'Title of the dialog that makes an Antigravity, Grok or Codex config on this Mac. {harness} is the product’s name.',
});
export const NEW_OPENAB_CONFIG_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'SoloCrew makes a folder of this name in harness/{folder} in the SoloCrew folder, a {harness} config of its own, and chooses it. Then sign it in with the command shown.',
	comment:
		'In the dialog that makes an Antigravity, Grok or Codex config on this Mac, above the name field. Keep harness/{folder} as it is: it is a folder’s path. {harness} is the product’s name.',
});
export const OPENAB_CLI_MISSING_DESCRIPTOR = msg({
	message: '{cli} isn’t on This Mac. Install it, then check again.',
	comment:
		'Under the config field of an agent that runs Antigravity, Grok or Codex when that CLI is missing. {cli} is the program’s name (agy, grok or codex), which stays as it is.',
});
export const OPENAB_CLI_TOO_OLD_DESCRIPTOR = msg({
	message: '{cli} {version} is too old to say whether it’s signed in. Update it, then check again.',
	comment:
		'Under the config field of an agent that runs Antigravity when its CLI is older than 1.5.28. {cli} is the program’s name (agy), {version} its version.',
});
export const OPENAB_SIGNED_IN_DESCRIPTOR = msg({
	message: 'This config is signed in.',
	comment: 'Under the config field of an agent that runs Antigravity, Grok or Codex once its check found it signed in.',
});
export const OPENAB_NOT_SIGNED_IN_DESCRIPTOR = msg({
	message: 'This config isn’t signed in. Sign it in from Terminal, then check again:',
	comment:
		'Under the config field of an agent that runs Antigravity, Grok or Codex when its check found it not signed in; the command that signs it in follows, with a copy button.',
});
export const OPENAB_SIGN_IN_UNKNOWN_DESCRIPTOR = msg({
	message:
		'SoloCrew can’t tell whether this config is signed in, so the agent can start. If it doesn’t answer, sign it in from Terminal:',
	comment:
		'Under the config field of an agent that runs Antigravity, Grok or Codex when the CLI’s answer didn’t say; the command that signs it in follows.',
});
export const OPENAB_CHECK_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t check this config: {reason}',
	comment:
		'Under the config field of an agent that runs Antigravity, Grok or Codex when the Mac app couldn’t check it; Check again is above. {reason} is the error, in English.',
});
export const SESSIONS_DESCRIPTOR = msg({
	message: 'Conversations at once',
	comment:
		'Label of the field of an agent that runs Antigravity, Grok or Codex: how many conversations OpenAB keeps going at the same time.',
});
export const SESSIONS_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'How many conversations it keeps going at the same time. Past that, it puts the oldest idle one aside to pick up later, and while all are busy a new one is turned away.',
	comment: 'Under the Conversations at once field of an agent that runs Antigravity, Grok or Codex.',
});
export const OPENAB_PROBLEM_MISSING_TOOL_DESCRIPTOR = msg({
	message: '{name} needs {reason}, which isn’t on this Mac.',
	comment:
		'Why an agent that runs through OpenAB didn’t start. {name} is the agent’s name, {reason} the missing program’s name (tmux, agy, grok or codex), which stays as it is.',
});
export const OPENAB_PROBLEM_NOT_SIGNED_IN_DESCRIPTOR = msg({
	message: '{name}’s config isn’t signed in. Sign it in from Terminal, then start it again:',
	comment:
		'Why an agent that runs Antigravity, Grok or Codex didn’t start; the command that signs its config in follows. {name} is the agent’s name.',
});
export const OPENAB_PROBLEM_BUN_DESCRIPTOR = msg({
	message: 'Couldn’t install bun, which codex-acp runs on. Check your internet connection, then try again.',
	comment:
		'Why a Codex agent didn’t start: no bun on this Mac, and downloading it failed. bun and codex-acp are programs’ names, which stay as they are.',
});
export const CONFIGS_TAB_DESCRIPTOR = msg({
	message: 'Configs',
	comment:
		'Tab in SoloCrew settings that lists every Mac’s configs, with their sign-in and who uses them, and edits the instructions SoloCrew writes into them.',
});
export const CONFIGS_DESCRIPTION_DESCRIPTOR = msg({
	message: 'Configs with the same name share their instructions and skills, on every Mac; each keeps its own sign-in.',
	comment: 'At the top of the Configs tab of SoloCrew settings.',
});
export const SHARED_INSTRUCTIONS_DESCRIPTOR = msg({
	message: 'Shared instructions',
	comment:
		'Heading on the Configs tab of SoloCrew settings, and the title of its page, for the part of the instructions every config gets.',
});
export const SHARED_INSTRUCTIONS_DESCRIPTION_DESCRIPTOR = msg({
	message: 'Written into every config SoloCrew manages, on every Mac, before the config’s own part.',
	comment: 'Under the Shared instructions heading on the Configs tab of SoloCrew settings and on its page.',
});
export const EDIT_INSTRUCTIONS_DESCRIPTOR = msg({
	message: 'Edit',
	context: 'solocrew-config',
	comment:
		'Button next to Shared instructions on the Configs tab of SoloCrew settings, which opens the editor of the instructions every config shares.',
});
export const CONFIGS_CHECKING_DESCRIPTOR = msg({
	message: 'Checking {mac}…',
	comment:
		'Shown on the Configs tab of SoloCrew settings while a Mac’s configs are read. {mac} is This Mac or a device’s name.',
});
export const PLATFORM_CONFIGS_DESCRIPTOR = msg({
	message: '{platform}:',
	comment:
		'Before a Mac’s configs of one platform on the Configs tab, as in “Claude: steward ✓ builder ✗”. {platform} is a product name such as Claude; keep it as it is.',
});
export const CONFIG_SIGN_IN_LABEL_DESCRIPTOR = msg({
	message: '{config}, {state}',
	comment:
		'What a screen reader says for a config’s button on the Configs tab, whose mark shows its sign-in. {config} is its name or folder; {state} is its sign-in, such as Signed in.',
});
export const CONFIG_SIGNED_IN_DESCRIPTOR = msg({
	message: 'Signed in',
	comment: 'A config’s sign-in on the Configs tab of SoloCrew settings.',
});
export const CONFIG_NOT_SIGNED_IN_DESCRIPTOR = msg({
	message: 'Not signed in',
	comment: 'A config’s sign-in on the Configs tab of SoloCrew settings.',
});
export const CONFIG_SIGN_IN_UNKNOWN_DESCRIPTOR = msg({
	message: 'Can’t tell',
	comment:
		'A config’s sign-in on the Configs tab of SoloCrew settings when it couldn’t be checked: the check failed, Claude Code isn’t installed on that Mac, or SoloCrew can’t check that kind of config yet.',
});
export const SIGN_IN_LEGEND_DESCRIPTOR = msg({
	message: '✓ signed in · ✗ not signed in · … checking · ? can’t tell',
	comment:
		'Under every Mac’s configs on the Configs tab of SoloCrew settings: what the mark after each config means. Keep the marks as they are.',
});
export const NEW_CONFIG_DESCRIPTOR = msg({
	message: 'New config',
	comment: 'Button on the Configs tab of SoloCrew settings that opens the page making a config on a Mac.',
});
export const NEW_CONFIG_DEVICE_DESCRIPTION_DESCRIPTOR = msg({
	message: 'The Mac to make it on: this one, or a device this Mac reaches now.',
	comment: 'Under the Device field of New config on the Configs tab of SoloCrew settings.',
});
export const PLATFORM_DESCRIPTOR = msg({
	message: 'Platform',
	comment: 'Field of New config on the Configs tab of SoloCrew settings: what the config is for.',
});
export const PLATFORM_CLAUDE_DESCRIPTOR = msg({
	message: 'Claude Code, the only platform so far.',
	comment:
		'Under the Platform heading of New config on the Configs tab: the config made is a Claude Code config. Claude Code is a product name; keep it as it is.',
});
export const NAME_OFFER_DESCRIPTOR = msg({
	message: 'Same instructions and skills as on {macs}',
	comment:
		'Under a config name New config on the Configs tab offers, one that other Macs have. {macs} is a list of Mac names, such as This Mac and Studio.',
});
export const NAME_OFFER_SOURCES_DESCRIPTOR = msg({
	message: 'With its instructions and skills from the SoloCrew folder',
	comment:
		'Under a config name New config on the Configs tab offers when its instructions or skills are in the SoloCrew folder and no Mac the tab reads has it.',
});
export const NEW_NAME_DESCRIPTOR = msg({
	message: 'A new name',
	comment: 'In New config on the Configs tab, the option, then the field, for typing a config name no Mac has yet.',
});
export const NEW_CONFIG_NAME_TAKEN_DESCRIPTOR = msg({
	message: '{device} has a config named {name} already.',
	comment:
		'Under the name typed in New config on the Configs tab when that Mac has a config of that name, ignoring case. {device} is This Mac or a device’s name; {name} is the name typed.',
});
export const INSTRUCTIONS_DESCRIPTOR = msg({
	message: 'Instructions',
	comment:
		'Heading on a config’s page on the Configs tab of SoloCrew settings, above the shared part of its instructions and its own part.',
});
export const SHARED_PART_DESCRIPTOR = msg({
	message: 'Shared part (every config)',
	comment: 'Label of the shared instructions, shown read-only on a config’s page on the Configs tab.',
});
export const NO_SHARED_PART_DESCRIPTOR = msg({
	message: 'None yet.',
	comment: 'Shown on a config’s page on the Configs tab while the shared instructions are empty.',
});
export const SHOW_ALL_DESCRIPTOR = msg({
	message: 'Show all',
	comment:
		'Button on a config’s page on the Configs tab that shows the whole shared instructions, not just their first lines.',
});
export const SHOW_LESS_DESCRIPTOR = msg({
	message: 'Show less',
	comment:
		'Button on a config’s page on the Configs tab that shows only the first lines of the shared instructions again.',
});
export const EDIT_SHARED_DESCRIPTOR = msg({
	message: 'Edit shared',
	comment:
		'Button on a config’s page on the Configs tab that opens the editor of the instructions every config shares.',
});
export const OWN_PART_DESCRIPTOR = msg({
	message: 'This config’s part',
	comment: 'Label of the text field with a config’s own part of its instructions, on its page on the Configs tab.',
});
export const INSTRUCTIONS_READ_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t read the instructions: {reason}',
	comment:
		'Shown on the Configs tab when the Mac app couldn’t read a part of the instructions. {reason} is the error, in English.',
});
export const INSTRUCTIONS_CHANGED_DESCRIPTOR = msg({
	message:
		'This file changed elsewhere since you opened it (an agent, or another Mac’s sync). What it holds now is below: use theirs, or keep yours and save it over theirs.',
	comment:
		'Above the text a part of the instructions holds now, when saving found that it changed since its editor opened it.',
});
export const USE_THEIRS_DESCRIPTOR = msg({
	message: 'Use theirs',
	comment:
		'Button that loads the instructions as they are now in place of the text typed, after saving found them changed elsewhere.',
});
export const KEEP_MINE_DESCRIPTOR = msg({
	message: 'Keep mine',
	comment:
		'Button that saves the text typed over the instructions as they are now, after saving found them changed elsewhere.',
});
export const INSTRUCTIONS_SAVE_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t save: {reason}',
	comment:
		'Shown on the Configs tab when the Mac app refused to save a part of the instructions. {reason} says why, in English.',
});
export const INSTRUCTIONS_SAVED_DESCRIPTOR = msg({
	message: 'Saved.',
	comment:
		'Shown on the Configs tab once a part of the instructions is saved, above what writing it into each Mac’s configs came to.',
});
export const APPLIED_DESCRIPTOR = msg({
	message: '{mac}: written.',
	comment:
		'After instructions were saved on the Configs tab: SoloCrew wrote them into that Mac’s configs. {mac} is This Mac or a device’s name.',
});
export const APPLIED_UNREACHABLE_DESCRIPTOR = msg({
	message:
		'Couldn’t reach {mac} ({reason}). Each config there gets the change when SoloCrew next starts an agent that uses it, or apply again.',
	comment:
		'After instructions were saved on the Configs tab, for a Mac this one couldn’t reach: each of its configs gets them when SoloCrew next starts an agent there that uses that config (a start applies only its agent’s config, and a Mac’s own start of its agents at login applies none). {mac} is that Mac’s name; {reason} is the error, in English.',
});
export const APPLIED_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t write them on {mac}: {reason}',
	comment:
		'After instructions were saved on the Configs tab, when writing them into a Mac’s configs failed. {mac} is This Mac or a device’s name; {reason} is the error, in English.',
});
export const APPLIED_EDITED_DESCRIPTOR = msg({
	message: 'On {mac}, the CLAUDE.md of {name} was changed outside SoloCrew, so it was left as it is.',
	comment:
		'After instructions were saved on the Configs tab, for a config whose instructions file someone else wrote or changed. {mac} is This Mac or a device’s name; {name} is the config’s name. Keep CLAUDE.md as it is: it is a file’s name.',
});
export const APPLY_AGAIN_DESCRIPTOR = msg({
	message: 'Apply again',
	comment:
		'Button on the Configs tab that writes the instructions into a Mac’s configs again, after that Mac couldn’t be reached or the write failed.',
});
export const USE_SOLOCREW_DESCRIPTOR = msg({
	message: 'Use SoloCrew’s',
	comment:
		'Button on the Configs tab, and the confirming button, that puts aside a CLAUDE.md changed outside SoloCrew and writes SoloCrew’s.',
});
export const USE_SOLOCREW_TITLE_DESCRIPTOR = msg({
	message: 'Use SoloCrew’s CLAUDE.md on {mac}?',
	comment:
		'Title of the confirmation of Use SoloCrew’s on the Configs tab. {mac} is This Mac or a device’s name. Keep CLAUDE.md as it is: it is a file’s name.',
});
export const USE_SOLOCREW_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'The CLAUDE.md there was changed outside SoloCrew. SoloCrew keeps it beside the new one as CLAUDE.md.edited-<date and time>, then writes its own from the instructions of {name}.',
	comment:
		'In the confirmation of Use SoloCrew’s on the Configs tab. {name} is the config’s name. Keep CLAUDE.md and CLAUDE.md.edited- as they are: they are file names.',
});
export const APPLY_DESCRIPTOR = msg({
	message: 'Apply',
	comment:
		'Button on a config’s page on the Configs tab that writes its instructions and skills into its configs on one Mac.',
});
export const APPLY_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t apply it on {mac}: {reason}',
	comment:
		'On a config’s page on the Configs tab, when writing its instructions and skills on a Mac failed, and under a config’s line in the results of saving the shared instructions, when Use SoloCrew’s for it failed. {mac} is This Mac or a device’s name; {reason} is the error, in English.',
});
export const INSTRUCTIONS_STALE_DESCRIPTOR = msg({
	message: 'Its CLAUDE.md on {mac} is older than its instructions, which changed since (by a sync, say).',
	comment:
		'On a config’s page on the Configs tab, above Apply. {mac} is This Mac or a device’s name. Keep CLAUDE.md as it is: it is a file’s name.',
});
export const SKILLS_UNLINKED_DESCRIPTOR = msg({
	message: 'Some of its skills on {mac} aren’t linked yet.',
	comment:
		'On a config’s page on the Configs tab, above Apply, which links them. {mac} is This Mac or a device’s name.',
});
export const INSTRUCTIONS_EDITED_DESCRIPTOR = msg({
	message: 'Its CLAUDE.md on {mac} was changed outside SoloCrew, so SoloCrew left it as it is.',
	comment:
		'On a config’s page on the Configs tab, above Use SoloCrew’s. {mac} is This Mac or a device’s name. Keep CLAUDE.md as it is: it is a file’s name.',
});
export const SIGN_IN_AGAIN_DESCRIPTOR = msg({
	message: 'Sign in again',
	context: 'solocrew-config',
	comment:
		'Button on a config’s page on the Configs tab, for a config that is signed in: it shows the command that signs it in again.',
});
export const SIGN_IN_COMMAND_DESCRIPTOR = msg({
	message: 'Run this in Terminal to sign it in, then check again:',
	comment: 'On a config’s page on the Configs tab, above the command that signs a config on this Mac in.',
});
export const DEVICE_SIGN_IN_COMMAND_DESCRIPTOR = msg({
	message:
		'Run this in this Mac’s Terminal, which opens {device} over SSH: sign in with this Mac’s browser, paste the code back, then check again:',
	comment:
		'On a config’s page on the Configs tab, above the command that signs a config on another Mac in. {device} is that Mac’s name.',
});
export const SKILLS_DESCRIPTOR = msg({
	message: 'Skills',
	comment: 'Heading on a config’s page on the Configs tab, above the skills SoloCrew links into its configs.',
});
export const NO_SKILLS_DESCRIPTOR = msg({
	message:
		'No skills yet. Skills go in configs/{name}/skills/ in the SoloCrew folder, each a folder with a SKILL.md; the Steward can make them there.',
	comment:
		'On a config’s page on the Configs tab while it has no skills. {name} is the config’s name. Keep configs/{name}/skills/ and SKILL.md as they are: a path and a file name.',
});
export const SKILL_LINKED_DESCRIPTOR = msg({
	message: '{mac}: linked',
	comment: 'A skill’s state on one Mac, on a config’s page on the Configs tab. {mac} is This Mac or a device’s name.',
});
export const SKILL_NOT_HERE_DESCRIPTOR = msg({
	message: '{mac}: arrives when the SoloCrew folder syncs there',
	comment:
		'A skill’s state on a Mac whose SoloCrew folder doesn’t have it yet, on a config’s page on the Configs tab. {mac} is a device’s name.',
});
export const SKILL_CONFLICT_DESCRIPTOR = msg({
	message: '{mac} has its own skill by that name, or its skills folder is a link or a file; SoloCrew left it',
	comment:
		'A skill’s state on a Mac whose config has something else at the skill’s name, or whose skills folder is a link or a file, which SoloCrew leaves, on a config’s page on the Configs tab. {mac} is This Mac or a device’s name.',
});
export const SKILL_MISSING_DESCRIPTOR = msg({
	message: '{mac}: not linked yet, which Apply does',
	comment:
		'A skill’s state on a Mac where SoloCrew hasn’t linked it yet, on a config’s page on the Configs tab. {mac} is This Mac or a device’s name.',
});
export const USED_BY_DESCRIPTOR = msg({
	message: 'Used by',
	comment: 'Heading on a config’s page on the Configs tab, above the agents and Stewards that use it.',
});
export const USED_BY_NOTHING_DESCRIPTOR = msg({
	message: 'Nothing yet.',
	comment: 'On a config’s page on the Configs tab when no agent or Steward uses it.',
});
export const USED_BY_AGENT_DESCRIPTOR = msg({
	message: 'Agent {name} ({mac})',
	comment:
		'An agent that uses a config, on its page on the Configs tab. {name} is the agent’s name; {mac} is This Mac or a device’s name.',
});
export const USED_BY_STEWARD_DESCRIPTOR = msg({
	message: 'Steward {name} ({mac})',
	comment:
		'A Steward that uses a config, on its page on the Configs tab. {name} is the Steward’s name; {mac} is This Mac or a device’s name.',
});
export const CONFIG_NOT_MANAGED_DESCRIPTOR = msg({
	message:
		'SoloCrew doesn’t change files in this folder: only the configs in the SoloCrew folder’s harness/ share instructions, skills and connectors.',
	comment:
		'On the page of a config SoloCrew doesn’t manage on the Configs tab, such as ~/.claude. Keep harness/ as it is: it is a folder’s name.',
});
export const DISCARD_INSTRUCTIONS_TITLE_DESCRIPTOR = msg({
	message: 'Discard your changes?',
	comment: 'Title of the question asked before leaving a page of the Configs tab whose instructions have unsaved text.',
});
export const DISCARD_INSTRUCTIONS_DESCRIPTION_DESCRIPTOR = msg({
	message: 'What you typed in the instructions isn’t saved yet.',
	comment: 'In the question asked before leaving a page of the Configs tab whose instructions have unsaved text.',
});
export const DISCARD_DESCRIPTOR = msg({
	message: 'Discard',
	comment: 'Button that leaves a page of the Configs tab without saving what was typed in its instructions.',
});
export const CONFIG_OFFERS_DESCRIPTION_DESCRIPTOR = msg({
	message: 'Or make one on {device} with a name SoloCrew knows, which shares that name’s instructions and skills:',
	comment:
		'Under the Claude config choice of an agent or a Steward, above a button for each config name other Macs have that this one doesn’t. {device} is This Mac or a device’s name.',
});
export const CONFIG_OFFER_DESCRIPTOR = msg({
	message: '{name} — from {macs}',
	comment:
		'Button under the Claude config choice of an agent or a Steward that makes a config named as one other Macs have. {name} is the config’s name; {macs} is a list of Mac names.',
});
export const CONFIG_OFFER_SOURCES_DESCRIPTOR = msg({
	message: '{name} — from the SoloCrew folder',
	comment:
		'Button under the Claude config choice of an agent or a Steward that makes a config of a name whose instructions or skills are in the SoloCrew folder, while the window knows no Mac that has it. {name} is the config’s name.',
});
export const CONFIG_NOT_MADE_DESCRIPTOR = msg({
	message: 'Not on {mac} yet: signing it in makes it.',
	comment:
		'On a config’s page on the Configs tab, for a config a Mac offers before its folder is there, such as the SoloCrew folder’s own. {mac} is This Mac or a device’s name.',
});
export const INSTRUCTIONS_TOO_LONG_DESCRIPTOR = msg({
	message: 'Too long: instructions take 256 KB at most.',
	comment: 'Under the instructions field on the Configs tab when the text is longer than SoloCrew saves.',
});
export const INSTRUCTIONS_NUL_DESCRIPTOR = msg({
	message: 'It has a NUL character, which instructions can’t hold.',
	comment:
		'Under the instructions field on the Configs tab when the text holds a NUL character, which SoloCrew doesn’t save. Keep NUL as it is: it is the name of a character.',
});
export const NEW_THIS_MAC_CONFIG_DESCRIPTOR = msg({
	message: 'New config on This Mac…',
	comment:
		'Button under the Claude config choice of the Steward or an agent on this Mac: it asks for a name, then makes a Claude config folder of that name in the SoloCrew folder.',
});
export const NEW_THIS_MAC_CONFIG_TITLE_DESCRIPTOR = msg({
	message: 'New Claude config on This Mac',
	comment: 'Title of the dialog that makes a Claude config on this Mac.',
});
export const NEW_THIS_MAC_CONFIG_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'SoloCrew makes a folder of this name in harness/claude in the SoloCrew folder, a Claude config of its own, and chooses it. Then sign it in with the command shown.',
	comment:
		'In the dialog that makes a Claude config on this Mac, above the name field. Keep harness/claude as it is: it is a folder’s path.',
});
export const CONNECTORS_DESCRIPTOR = msg({
	message: 'Connectors',
	comment:
		'Heading on a config’s page on the Configs tab of SoloCrew settings, above the MCP servers (connectors, such as Figma) its agents reach.',
});
export const CONNECTORS_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'The MCP servers its agents reach, such as Figma. Every Claude Code config of this name gets the same list, on every Mac, and Claude Code signs in to each itself.',
	comment:
		'Under the Connectors heading on a config’s page on the Configs tab of SoloCrew settings. Claude Code is a product name; keep it as it is.',
});
export const CONNECTORS_READ_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t read the connectors on {mac}: {reason}',
	comment:
		'Shown on a config’s page on the Configs tab of SoloCrew settings when a Mac’s connectors couldn’t be read; Check again follows. {mac} is This Mac or a device’s name; {reason} is the error, in English.',
});
export const NO_CONNECTORS_DESCRIPTOR = msg({
	message: 'No connectors yet.',
	comment:
		'Shown on a config’s page on the Configs tab of SoloCrew settings under a Mac whose config reaches no MCP server.',
});
export const CONNECTOR_SOURCE_USER_DESCRIPTOR = msg({
	message: 'Yours',
	comment:
		'Where a connector on a config’s page on the Configs tab of SoloCrew settings comes from: the user added it to this config themselves, not through SoloCrew.',
});
export const CONNECTOR_SOURCE_PLUGIN_DESCRIPTOR = msg({
	message: 'Plugin {plugin}',
	comment:
		'Where a connector on a config’s page on the Configs tab of SoloCrew settings comes from: a Claude Code plugin. {plugin} is the plugin’s name.',
});
export const CONNECTOR_CONNECTED_DESCRIPTOR = msg({
	message: 'Connected',
	context: 'solocrew-connector',
	comment: 'A connector’s state on a config’s page on the Configs tab of SoloCrew settings: Claude Code reaches it.',
});
export const CONNECTOR_NEEDS_SIGN_IN_DESCRIPTOR = msg({
	message: 'Needs sign-in',
	comment:
		'A connector’s state on a config’s page on the Configs tab of SoloCrew settings: Claude Code has to sign in to it first; a Sign in button follows.',
});
export const CONNECTOR_FAILED_DESCRIPTOR = msg({
	message: 'Failed: {reason}',
	context: 'solocrew-connector',
	comment:
		'A connector’s state on a config’s page on the Configs tab of SoloCrew settings: Claude Code couldn’t reach it. {reason} is why, in English.',
});
export const CONNECTOR_FAILED_NO_REASON_DESCRIPTOR = msg({
	message: 'Failed',
	context: 'solocrew-connector',
	comment:
		'A connector’s state on a config’s page on the Configs tab of SoloCrew settings: Claude Code couldn’t reach it, without saying why.',
});
export const CONNECTOR_NOT_CHECKED_DESCRIPTOR = msg({
	message: 'Not checked: it’s checked when an agent starts with this config',
	comment:
		'A connector’s state on a config’s page on the Configs tab of SoloCrew settings: a program Claude Code starts, which it checks only when an agent starts with this config.',
});
export const CONNECTOR_PENDING_APPROVAL_DESCRIPTOR = msg({
	message: 'Pending approval',
	context: 'solocrew-connector',
	comment:
		'A connector’s state on a config’s page on the Configs tab of SoloCrew settings: it waits for the user to approve it in Claude Code.',
});
export const CONNECTOR_MISSING_DESCRIPTOR = msg({
	message: 'Not written into the config on {mac} yet',
	comment:
		'A connector of SoloCrew’s list on a config’s page on the Configs tab of SoloCrew settings that isn’t in that Mac’s config yet; Apply, which writes it, follows. {mac} is This Mac or a device’s name.',
});
export const CONNECTOR_CONFLICT_DESCRIPTOR = msg({
	message: 'The config on {mac} has its own server by this name, which SoloCrew left as it is',
	comment:
		'A connector of SoloCrew’s list on a config’s page on the Configs tab of SoloCrew settings whose name the user already gave a server of their own in that Mac’s config. {mac} is This Mac or a device’s name.',
});
export const CONNECTOR_REMOVED_DESCRIPTOR = msg({
	message: 'Taken off the list: Apply removes it from the config on {mac}',
	comment:
		'A connector SoloCrew wrote into that Mac’s config and its list no longer has, on a config’s page on the Configs tab of SoloCrew settings; Apply, which removes it, follows. {mac} is This Mac or a device’s name.',
});
export const LET_SOLOCREW_MANAGE_DESCRIPTOR = msg({
	message: 'Let SoloCrew manage',
	comment:
		'Button on a config’s page on the Configs tab of SoloCrew settings under a connector the user added to the config themselves: SoloCrew puts it on the config’s list, so every config of that name gets it.',
});
export const REMOVE_CONNECTOR_DESCRIPTOR = msg({
	message: 'Remove',
	comment:
		'Button on a config’s page on the Configs tab of SoloCrew settings that takes a connector off SoloCrew’s list, and its confirming button.',
});
export const REMOVE_CONNECTOR_TITLE_DESCRIPTOR = msg({
	message: 'Remove {name}?',
	comment: 'Title of the question asked before a connector comes off a config’s list. {name} is the connector’s name.',
});
export const REMOVE_CONNECTOR_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'It goes from every config named {config}, on every Mac. A Mac that can’t be reached now loses it when SoloCrew next starts an agent that uses that config there.',
	comment: 'In the question asked before a connector comes off a config’s list. {config} is the config’s name.',
});
export const REMOVING_CONNECTOR_DESCRIPTOR = msg({
	message: 'Removing {name} from each config of this name…',
	comment:
		'Shown on a config’s page on the Configs tab of SoloCrew settings while a connector comes off its list and out of each config of that name. {name} is the connector’s name.',
});
export const ADOPTING_CONNECTOR_DESCRIPTOR = msg({
	message: 'Putting {name} on SoloCrew’s list…',
	comment:
		'Shown on a config’s page on the Configs tab of SoloCrew settings after Let SoloCrew manage, while the connector goes onto the config’s list. {name} is the connector’s name.',
});
export const REMOVE_CONNECTOR_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t remove {name}: {reason}',
	comment:
		'Shown on a config’s page on the Configs tab of SoloCrew settings when a connector couldn’t come off its list. {name} is the connector’s name; {reason} says why, in English.',
});
export const ADOPT_CONNECTOR_FAILED_DESCRIPTOR = msg({
	message: 'SoloCrew couldn’t take over {name}: {reason}',
	comment:
		'Shown on a config’s page on the Configs tab of SoloCrew settings when Let SoloCrew manage was refused, say for a key written into the connector. {name} is the connector’s name; {reason} says why, in English.',
});
export const CONNECTOR_APPLY_UNREACHABLE_DESCRIPTOR = msg({
	message:
		'Couldn’t reach {mac} ({reason}): its config gets the change when SoloCrew next starts an agent that uses it there.',
	comment:
		'Shown on a config’s page on the Configs tab of SoloCrew settings after its connectors changed, for a Mac this one couldn’t reach. {mac} is that Mac’s name; {reason} is the error, in English.',
});
export const CONNECTOR_APPLY_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t write the change into the config on {mac}: {reason}',
	comment:
		'Shown on a config’s page on the Configs tab of SoloCrew settings after its connectors changed, when writing them into a Mac’s config failed. {mac} is This Mac or a device’s name; {reason} is the error, in English.',
});
export const CONNECTOR_LIST_PROBLEM_DESCRIPTOR = msg({
	message: 'In the list: {problem}',
	comment:
		'Shown on a config’s page on the Configs tab of SoloCrew settings, one line each, for what of the config’s list of connectors SoloCrew skipped or couldn’t read. {problem} says what, in English.',
});
export const ADD_CONNECTOR_DESCRIPTOR = msg({
	message: 'Add a connector',
	comment:
		'Button on a config’s page on the Configs tab of SoloCrew settings that opens adding a connector to the config’s list, and that page’s heading.',
});
export const FROM_THE_LIST_DESCRIPTOR = msg({
	message: 'From the list',
	comment: 'On the page that adds a connector to a config: choose one of the connectors SoloCrew offers.',
});
export const CUSTOM_CONNECTOR_DESCRIPTOR = msg({
	message: 'Custom',
	comment: 'On the page that adds a connector to a config: paste a server SoloCrew doesn’t offer.',
});
export const CONNECTOR_ADD_DESCRIPTOR = msg({
	message: 'Add',
	comment: 'Button that adds the connector chosen or pasted to the config’s list.',
});
export const ADDING_CONNECTOR_DESCRIPTOR = msg({
	message: 'Adding it and writing it into each config of this name…',
	comment:
		'Shown on the page that adds a connector while it goes onto the config’s list and into each config of that name.',
});
export const ADD_CONNECTOR_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t add it: {reason}',
	comment:
		'Shown on the page that adds a connector when it was refused, say for a name the list has already. {reason} says why, in English.',
});
export const CATALOG_CODING_DESCRIPTOR = msg({
	message: 'Coding',
	comment: 'A group of connectors on the page that adds one: for writing and running code.',
});
export const CATALOG_MONITORING_DESCRIPTOR = msg({
	message: 'Monitoring',
	comment: 'A group of connectors on the page that adds one: errors, logs and analytics.',
});
export const CATALOG_DOCS_DESCRIPTOR = msg({
	message: 'Docs and tasks',
	comment: 'A group of connectors on the page that adds one: documents, notes and task lists.',
});
export const CATALOG_DESIGN_DESCRIPTOR = msg({
	message: 'Design',
	comment: 'A group of connectors on the page that adds one: design tools.',
});
export const CATALOG_SALES_DESCRIPTOR = msg({
	message: 'Sales and support',
	comment: 'A group of connectors on the page that adds one: payments and customer support.',
});
export const CATALOG_MAIL_DESCRIPTOR = msg({
	message: 'Mail and meetings',
	comment: 'A group of connectors on the page that adds one: mail and meeting notes.',
});
export const ON_THE_LIST_DESCRIPTOR = msg({
	message: '{line} (on the list already)',
	comment: 'A connector on the page that adds one, which the config’s list has already. {line} says what it does.',
});
export const CATALOG_SITE_DESCRIPTOR = msg({
	message: 'Your {name} site',
	comment:
		'Above the sites a connector can be added at, such as Datadog’s US1 or EU, on the page that adds one. {name} is the vendor, such as Datadog.',
});
export const CATALOG_HOST_DESCRIPTOR = msg({
	message: '{name} address (optional)',
	comment:
		'Label of the field for a self-managed instance’s address, on the page that adds a connector. {name} is the vendor, such as GitLab.',
});
export const CATALOG_HOST_HINT_DESCRIPTOR = msg({
	message: 'For a self-managed or Dedicated {name}. Leave it empty for {host}.',
	comment:
		'Under the address field of a connector such as GitLab, on the page that adds one. {name} is the vendor; {host} is its own site, such as gitlab.com.',
});
export const CATALOG_HOST_INVALID_DESCRIPTOR = msg({
	message: 'Give a host such as {example}, with its port if it needs one.',
	comment:
		'Under the address field of a connector such as GitLab when what is typed isn’t a host. {example} is an example host.',
});
export const CUSTOM_CONNECTOR_LABEL_DESCRIPTOR = msg({
	message: 'A server’s address, its JSON entry, or a claude mcp add line',
	comment:
		'Label of the field on the page that adds a connector, where a server is pasted. Keep claude mcp add as it is: it is a command.',
});
export const CONNECTOR_PREVIEW_REFUSED_DESCRIPTOR = msg({
	message: 'SoloCrew can’t add this: {reason}',
	comment:
		'Under the field on the page that adds a connector, when what is pasted can’t be added, say for a key written into it. {reason} says why, in English.',
});
export const CONNECTOR_PREVIEW_DESCRIPTOR = msg({
	message: 'Adds {name}, reached over {transport} at {host}.',
	comment:
		'On the page that adds a connector, what SoloCrew understood of the server pasted. {name} is its name; {transport} is HTTP or SSE; {host} is its address’s host.',
});
export const CONNECTOR_PREVIEW_PROGRAM_DESCRIPTOR = msg({
	message: 'Adds {name}, a program Claude Code starts: {command}.',
	comment:
		'On the page that adds a connector, what SoloCrew understood of the server pasted, one Claude Code runs as a program. {name} is its name; {command} is the program.',
});
export const CONNECTOR_PREVIEW_KEYS_DESCRIPTOR = msg({
	message: 'Keys it needs: {keys}',
	comment:
		'On the page that adds a connector, under what SoloCrew understood of the server pasted: the names of the keys it needs. {keys} is a list of names.',
});
export const SIGN_IN_STARTING_DESCRIPTOR = msg({
	message: 'Starting the sign-in to {server}…',
	comment:
		'Shown on a config’s page on the Configs tab of SoloCrew settings after Sign in, while Claude Code gets ready. {server} is the connector’s name.',
});
export const SIGN_IN_WAITING_DESCRIPTOR = msg({
	message: 'Finish signing in to {server} in your browser.',
	comment:
		'Shown on a config’s page on the Configs tab of SoloCrew settings while a connector’s sign-in waits for the browser; Cancel follows. {server} is the connector’s name.',
});
export const SIGN_IN_PASTE_DESCRIPTOR = msg({
	message:
		'After you authorize, the browser goes to an address that starts with http://localhost:{port}/callback, whose page may not load, which is fine. Copy that whole address from the browser and paste it here.',
	comment:
		'Shown on a config’s page while a connector’s sign-in for another Mac waits for the address the browser goes to after authorizing. {port} is a number; keep http://localhost: and /callback as they are.',
});
export const SIGN_IN_PASTE_LABEL_DESCRIPTOR = msg({
	message: 'The address after authorizing',
	comment:
		'Label of the field where the address the browser goes to after authorizing is pasted, for a connector’s sign-in.',
});
export const SIGN_IN_SEND_DESCRIPTOR = msg({
	message: 'Send',
	comment: 'Button that hands a connector’s sign-in the address pasted.',
});
export const SIGNED_IN_TO_DESCRIPTOR = msg({
	message: 'Signed in to {server}.',
	comment:
		'Shown on a config’s page on the Configs tab of SoloCrew settings once a connector’s sign-in finished. {server} is the connector’s name.',
});
export const SIGN_IN_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t sign in to {server}: {reason}',
	comment:
		'Shown on a config’s page on the Configs tab of SoloCrew settings when a connector’s sign-in failed; Try again follows. {server} is the connector’s name; {reason} says why, in English.',
});
export const SIGN_IN_EXPIRED_DESCRIPTOR = msg({
	message: 'Signing in to {server} took too long.',
	comment:
		'Shown on a config’s page on the Configs tab of SoloCrew settings when a connector’s sign-in wasn’t finished in 10 minutes; Try again follows. {server} is the connector’s name.',
});
/** Each catalog connector's line, by its ID: what it lets an agent do. */
export const CATALOG_LINES: Readonly<Record<string, MessageDescriptor>> = {
	vercel: msg({
		message: 'Check deployments and read their logs',
		comment:
			'What the Vercel connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	sentry: msg({
		message: 'Look into errors and the events behind them',
		comment:
			'What the Sentry connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	datadog: msg({
		message: 'Search logs, metrics and monitors',
		comment:
			'What the Datadog connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	posthog: msg({
		message: 'Query product analytics and feature flags',
		comment:
			'What the PostHog connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	cloudflare: msg({
		message: 'Manage Workers, DNS and the rest of an account',
		comment:
			'What the Cloudflare connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	supabase: msg({
		message: 'Query databases and manage projects',
		comment:
			'What the Supabase connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	neon: msg({
		message: 'Run SQL and manage Postgres branches',
		comment: 'What the Neon connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	netlify: msg({
		message: 'Deploy sites and check their builds',
		comment:
			'What the Netlify connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	gitlab: msg({
		message: 'Read and update issues and merge requests',
		comment:
			'What the GitLab connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	context7: msg({
		message: 'Current docs and examples for code libraries',
		comment:
			'What the Context7 connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	atlassian: msg({
		message: 'Jira issues and Confluence pages',
		comment:
			'What the Atlassian connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	notion: msg({
		message: 'Search, read and edit pages',
		comment:
			'What the Notion connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	stripe: msg({
		message: 'Look up payments, customers and subscriptions',
		comment:
			'What the Stripe connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	clickup: msg({
		message: 'Manage tasks, lists and docs',
		comment:
			'What the ClickUp connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	airtable: msg({
		message: 'Query and edit bases, tables and records',
		comment:
			'What the Airtable connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	todoist: msg({
		message: 'Add, sort and complete tasks',
		comment:
			'What the Todoist connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	zapier: msg({
		message: 'Run actions in the apps you set up in Zapier',
		comment:
			'What the Zapier connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	granola: msg({
		message: 'Search meeting notes and transcripts',
		comment:
			'What the Granola connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	intercom: msg({
		message: 'Search conversations, contacts and articles',
		comment:
			'What the Intercom connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
	figma: msg({
		message: 'Read designs, components and variables',
		comment: 'What the Figma connector lets an agent do, under its name on the page that adds a connector to a config.',
	}),
};
export const DEVICE_MAIN_FOLDER_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'The agent works in this folder, inside ~/SoloCrew/workspace/ on {device}. An existing folder keeps what’s in it.',
	comment:
		'Explains the main folder field for an agent on another Mac; the folder’s full path follows. {device} is that Mac’s name; ~/SoloCrew/workspace/ is a path, keep it as it is.',
});
export const DEVICE_EXTRA_FOLDERS_DESCRIPTION_DESCRIPTOR = msg({
	message: 'Optional: other folders on {device} the agent can work in too, each typed as its full path.',
	comment: 'Explains the extra folders field for an agent on another Mac. {device} is that Mac’s name.',
});
export const DEVICE_FOLDER_LABEL_DESCRIPTOR = msg({
	message: 'Folder on {device}',
	comment:
		'Label of the field where an extra folder on another Mac is typed as its full path, such as /Users/name/Notes. {device} is that Mac’s name.',
});
export const DEVICE_FOLDER_NOT_THERE_DESCRIPTOR = msg({
	message:
		'{folder} isn’t a folder on {device} that this Mac can read over SSH. One in Desktop, Documents or Downloads needs Remote Login’s “Allow full disk access for remote users” turned on there.',
	comment:
		'Shown when an extra folder typed for an agent on another Mac isn’t there, or can’t be read over SSH. {device} is that Mac’s name; Desktop, Documents, Downloads and the quoted option are names macOS shows, use them as macOS does in your language.',
});
export const AGENT_UNREACHABLE_DESCRIPTOR = msg({
	message: 'Device unreachable',
	comment: 'Status of an agent on another Mac that this Mac can’t reach now, so whether it runs isn’t known.',
});
export const PROBLEM_DEVICE_UNREACHABLE_DESCRIPTOR = msg({
	message: 'This Mac can’t reach the Mac {name} runs on, so it can’t start, stop or check it: {reason}',
	comment:
		'On the Agents tab, for an agent on another Mac this Mac can’t reach. {name} is the agent’s name; {reason} says why, in English.',
});
export const REMOVE_DEVICE_AGENTS_BODY_DESCRIPTOR = msg({
	message:
		'This Mac takes its key off {name} when it can reach it, then forgets it; adding it again takes its password. {agents} keep running on {name}, and their data stays, but this Mac can’t reach them any more.',
	comment:
		'Body of the confirmation before removing a device with agents or a Steward on it. {name} is the Mac’s name; {agents} is a list of the names of the agents and the Steward on it.',
});
export const ADD_DEVICE_STEWARD_DESCRIPTOR = msg({
	message: 'Add a Steward on another device',
	comment:
		'Button on the Steward tab of SoloCrew settings, under the list of Stewards, that opens the form adding a Steward on another Mac paired with this one.',
});
export const DEVICE_STEWARD_INTRO_DESCRIPTOR = msg({
	message:
		'A Steward on another Mac runs Claude Code there, in that Mac’s SoloCrew folder, with a bot and a channel of its own. It keeps running while this Mac is closed and looks after that Mac’s agents.',
	comment: 'At the top of the form that adds a Steward on another Mac paired with this one.',
});
export const DEVICE_STEWARD_DEVICE_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'The Mac it runs on: a paired device this Mac reaches now. Each has one Steward at most, and it stays there.',
	comment: 'Under the Device field of the form that adds a Steward on another Mac.',
});
export const NO_DEVICE_FOR_STEWARD_DESCRIPTOR = msg({
	message: 'No paired device is left without a Steward. Add a Mac on the Devices tab first.',
	comment:
		'Under the Device field of the form that adds a Steward on another Mac, when every paired Mac has a Steward, or none is paired. Devices is the name of a tab in SoloCrew settings.',
});
export const STEWARD_COMMUNITY_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'Choose the community its bot joins, where its channel is made. Only communities where you can create an agent are listed.',
	comment: 'Explains the community field of the form that adds a Steward on another Mac.',
});
export const NO_STEWARD_COMMUNITIES_DESCRIPTOR = msg({
	message:
		'None of your communities lets you add a Steward, which takes these permissions: {permissions}. Create a community of your own, or ask a community’s owner for them.',
	comment:
		'Shown in the form that adds a Steward on another Mac when no community the user is in lets them add its bot and make its channel. {permissions} lists the permissions’ names as the permission settings show them.',
});
export const STEWARD_COMMUNITY_NOT_ALLOWED_DESCRIPTOR = msg({
	message: 'You can no longer add a Steward in this community, which takes these permissions: {permissions}.',
	comment:
		'Under the community field of the form that adds a Steward on another Mac, when the user lost the permissions to add its bot or make its channel in the community a failed try used. {permissions} lists the permissions’ names as the permission settings show them.',
});
export const STEWARD_CHANNEL_COMMUNITY_NOT_ALLOWED_DESCRIPTOR = msg({
	message:
		'{name} already has its channel in this community, where you can no longer add a Steward, so it can’t be finished. That takes these permissions: {permissions}.',
	comment:
		'Under the community field of the form that adds a Steward on another Mac, when the Steward being finished has its channel in a community where the user lost the permissions to add its bot or make channels. {name} is the Steward’s name; {permissions} lists the permissions’ names as the permission settings show them.',
});
export const DEVICE_STEWARD_NAME_DESCRIPTION_DESCRIPTOR = msg({
	message: 'Its bot, its channel and its window on that Mac are named after it.',
	comment: 'Under the name field of the form that adds a Steward on another Mac.',
});
export const STEWARD_NAME_TAKEN_DESCRIPTOR = msg({
	message: 'An agent, or another Steward, already has this name.',
	comment:
		'Under the name field of the form that adds a Steward on another Mac, when the name is the Steward’s window name, an agent’s or another Steward’s, ignoring case.',
});
export const DEVICE_STEWARD_PROBLEM_NOT_SET_UP_DESCRIPTOR = msg({
	message: '{name} isn’t fully set up. Add a Steward on its device again to finish it.',
	comment:
		'Why a Steward on another Mac didn’t start: its setup stopped part way. {name} is the Steward’s name; Add a Steward on another device is the button under the list.',
});
export const DEVICE_STEWARD_PROBLEM_MISSING_TOOLS_DESCRIPTOR = msg({
	message: 'tmux or Claude Code is missing on the Mac {name} runs on.',
	comment: 'Why a Steward on another Mac didn’t start. {name} is the Steward’s name.',
});
export const DEVICE_STEWARD_PROBLEM_WINDOW_TAKEN_DESCRIPTOR = msg({
	message:
		'A tmux window called {name} is already open in its session and isn’t this Steward’s, so it’s left alone. Close or rename it, then start the Steward.',
	comment: 'Why a Steward on another Mac didn’t start: another tmux window there has its name. {name} is its name.',
});
export const RESIDENT_DESCRIPTOR = msg({
	message: 'Resident',
	comment:
		'Shown on the Steward tab of SoloCrew settings next to the one Steward marked resident: the one that runs the work only one Steward should do.',
});
export const MAKE_RESIDENT_DESCRIPTOR = msg({
	message: 'Make resident',
	comment: 'Button on the Steward tab of SoloCrew settings that marks this Steward resident instead of another.',
});
export const RESIDENT_DESCRIPTION_DESCRIPTOR = msg({
	message:
		'The resident Steward does the jobs only one Steward should do, so they aren’t done twice: keeping project forums in step with the task files; posting reminders to your inbox about tasks that are overdue, waiting for your OK or assigned to you; and passing what you pick on a decision card on to the agent. Put it on a Mac that stays on: on a laptop, these jobs stop while it sleeps or is off. One Steward is resident at a time; Make resident on another moves the mark. Nothing uses the mark yet: these jobs come with the task system.',
	comment: 'Under the list of Stewards on the Steward tab of SoloCrew settings, explaining the Resident mark.',
});
export const RESIDENT_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t make {name} resident: {reason}',
	comment:
		'Under the list of Stewards when the Mac app refused to mark one resident. {name} is the Steward’s name; {reason} says why, in English.',
});
export const CLAIMED_AGENTS_DESCRIPTOR = msg({
	message: 'OpenClaw and Hermes',
	comment:
		'Heading on the Agents tab of SoloCrew settings above the agents of OpenClaw and Hermes gateways SoloCrew was told about. OpenClaw and Hermes are the names of two agent programs; keep them as they are.',
});
export const ADD_EXISTING_AGENTS_DESCRIPTOR = msg({
	message: 'Add existing agents',
	comment:
		'Button on the Agents tab of SoloCrew settings, and the page it opens, that finds the OpenClaw and Hermes agents already running on a Mac and lets SoloCrew show them.',
});
export const CLAIM_INTRO_DESCRIPTOR = msg({
	message:
		'SoloCrew looks for the OpenClaw and Hermes agents a Mac already runs. Adding them records where each one is, so this tab shows it with its status. Nothing on that Mac changes and nothing restarts; starting and stopping them, and connecting them to SoloCrew, come later.',
	comment: 'At the top of the Add existing agents page on the Agents tab of SoloCrew settings.',
});
export const LOOKING_FOR_AGENTS_DESCRIPTOR = msg({
	message: 'Looking for agents…',
	comment: 'Shown on the Add existing agents page while SoloCrew scans the chosen Mac for OpenClaw and Hermes agents.',
});
export const SCAN_AGAIN_DESCRIPTOR = msg({
	message: 'Scan again',
	comment: 'Button on the Add existing agents page that scans the chosen Mac for OpenClaw and Hermes agents again.',
});
export const SCAN_UNREACHABLE_DESCRIPTOR = msg({
	message: 'This Mac can’t reach {device}: {reason}',
	comment:
		'On the Add existing agents page, and under an OpenClaw or Hermes agent on the Agents tab, when this Mac can’t reach the Mac it scans. {device} is that Mac’s name; {reason} says why, in English.',
});
export const SCAN_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t look for agents: {reason}',
	comment:
		'On the Add existing agents page, and under an OpenClaw or Hermes agent on the Agents tab, when scanning its Mac failed. {reason} says why, in English.',
});
export const NO_GATEWAYS_DESCRIPTOR = msg({
	message:
		'No OpenClaw or Hermes gateway that starts at login was found on that Mac. Only gateways launchd starts at login are found.',
	comment:
		'On the Add existing agents page when the chosen Mac has no OpenClaw or Hermes gateway. A gateway is the program that runs the agents; launchd is the macOS service that starts programs at login.',
});
export const GATEWAY_UNREADABLE_DESCRIPTOR = msg({
	message: 'This gateway’s agents can’t be listed: {reason}',
	comment:
		'Under an OpenClaw gateway on the Add existing agents page, and under its agent on the Agents tab, when its config can’t be read. {reason} says why, in English.',
});
export const GATEWAY_NOT_LOADED_DESCRIPTOR = msg({
	message: 'Not loaded',
	comment: 'Status of an OpenClaw or Hermes gateway whose job launchd, the macOS service that starts it, doesn’t know.',
});
export const GATEWAY_GONE_DESCRIPTOR = msg({
	message: 'Gateway not found',
	comment:
		'Status of an OpenClaw or Hermes agent on the Agents tab when its Mac no longer has the gateway SoloCrew recorded it in.',
});
export const AGENT_LEFT_GATEWAY_DESCRIPTOR = msg({
	message: 'Not in this gateway any more',
	comment: 'Status of an OpenClaw or Hermes agent on the Agents tab when its gateway no longer lists it.',
});
export const FOLDER_BY_HARNESS_DESCRIPTOR = msg({
	message: '{harness} decides where it works',
	comment:
		'Shown in place of the main folder of an OpenClaw or Hermes agent whose files don’t name one. {harness} is OpenClaw or Hermes.',
});
export const PLATFORM_OFF_DESCRIPTOR = msg({
	message: 'Off',
	context: 'solocrew-platform',
	comment: 'After a chat account of an OpenClaw agent, such as Discord writer-bot, when the account is turned off.',
});
export const ON_SOLOCREW_DESCRIPTOR = msg({
	message: 'on SoloCrew',
	comment:
		'After a Discord account of an OpenClaw agent, such as Discord writer-bot, when the account talks to this SoloCrew server.',
});
export const PLATFORM_STATE_DESCRIPTOR = msg({
	message:
		'{state, select, connected {Connected} connecting {Connecting} retrying {Retrying} disconnected {Disconnected} disabled {Disabled} paused {Paused} fatal {Failed} running {Running} other {{state}}}',
	comment:
		'The state of a chat platform of a Hermes agent, after its name, such as Discord. Translate each branch; keep {state} in the last one, a state Hermes writes that SoloCrew doesn’t know.',
});
export const ADDED_DESCRIPTOR = msg({
	message: 'Added',
	comment: 'Next to an agent on the Add existing agents page that SoloCrew already shows on the Agents tab.',
});
export const ADD_CHECKED_DESCRIPTOR = msg({
	message: '{count, plural, =0 {Add} one {Add # agent} other {Add # agents}}',
	comment: 'Button on the Add existing agents page that adds the checked agents. {count} is how many are checked.',
});
export const CLAIM_REFUSED_DESCRIPTOR = msg({
	message: 'Couldn’t add them: {reason}',
	comment:
		'Above the Add button on the Add existing agents page when adding the checked agents was refused, for example because a gateway changed since the scan. {reason} says why, in English.',
});
export const REMOVE_FROM_SOLOCREW_DESCRIPTOR = msg({
	message: 'Remove from SoloCrew',
	comment:
		'Button under an OpenClaw or Hermes agent on the Agents tab, and in its confirmation, that makes SoloCrew forget the agent; nothing changes on its Mac.',
});
export const UNCLAIM_TITLE_DESCRIPTOR = msg({
	message: 'Remove {name} from SoloCrew?',
	comment: 'Title of the confirmation before SoloCrew forgets an OpenClaw or Hermes agent. {name} is the agent’s name.',
});
export const UNCLAIM_BODY_DESCRIPTOR = msg({
	message: '{name} stays as it is on its Mac. Only SoloCrew’s record of it goes, and you can add it again later.',
	comment: 'Body of the confirmation before SoloCrew forgets an OpenClaw or Hermes agent. {name} is the agent’s name.',
});
export const UNCLAIM_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t remove {name} from SoloCrew: {reason}',
	comment:
		'Under an OpenClaw or Hermes agent on the Agents tab when SoloCrew couldn’t forget it. {name} is the agent’s name; {reason} says why, in English.',
});
export const JOIN_CREW_DESCRIPTOR = msg({
	message: 'Add to a community',
	comment:
		'Button under an OpenClaw agent on the Agents tab of SoloCrew settings, and the page it opens, that adds the agent’s bot, already on this server, to one of the user’s communities with a channel of its own.',
});
export const IN_CREW_DESCRIPTOR = msg({
	message: 'In {crew}',
	comment:
		'Under an OpenClaw agent on the Agents tab once it was added to a community, before the button that opens its channel. {crew} is the community’s name.',
});
export const CREW_ELSEWHERE_DESCRIPTOR = msg({
	message:
		'{joined, select, true {{owner} added it to a community on {server}.} other {{owner} on {server} is adding it to a community.}}',
	comment:
		'Under an OpenClaw agent on the Agents tab when another account, or the same one on another server, added it, or is adding it, to a community. {owner} is that account’s name; {server} the server’s address. Translate both branches.',
});
export const UNCLAIM_JOINED_BODY_DESCRIPTOR = msg({
	message:
		'{name} stays as it is on its Mac. Its bot stays in {crew}, and so does what SoloCrew changed in its OpenClaw settings; to take the bot out, remove it in the community’s own settings. Only SoloCrew’s record of it goes.',
	comment:
		'Body of the confirmation before SoloCrew forgets an OpenClaw agent it added, or began adding, to a community. {name} is the agent’s name; {crew} the community’s name.',
});
export const JOIN_CREW_INTRO_DESCRIPTOR = msg({
	message:
		'Adding {name} to a community gives it a channel of its own there, where it answers you, as an agent you create does.',
	comment: 'At the top of the Add to a community page for an OpenClaw agent. {name} is the agent’s name.',
});
export const JOIN_CREW_COMMUNITY_DESCRIPTION_DESCRIPTOR = msg({
	message: 'Choose the community its bot joins. Only communities where you can create an agent are listed.',
	comment: 'Explains the community field of the Add to a community page for an OpenClaw agent.',
});
export const CREW_FIXED_DESCRIPTOR = msg({
	message: 'Its channel is in {crew} already, so it stays in that community.',
	comment:
		'On the Add to a community page for an OpenClaw agent, when a try already made its channel. {crew} is the community’s name.',
});
export const JOIN_BOT_DESCRIPTOR = msg({
	message: 'Its bot on this server: {bot}, ID {id}',
	comment:
		'On the Add to a community page for an OpenClaw agent. {bot} is its bot’s name as the server has it; {id} the bot’s ID.',
});
export const BOT_PRIVATE_DESCRIPTOR = msg({
	message: 'Only its bot’s owner can add it to a community: another account made the bot, and it isn’t public.',
	comment:
		'On the Add to a community page for an OpenClaw agent, when the server lets only the bot’s owner add it, either before trying or when a try was refused for it.',
});
export const BOT_READ_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t read its bot on this server: {reason}',
	comment:
		'On the Add to a community page for an OpenClaw agent, when reading its bot from the server failed, next to a Try again button. {reason} is the server’s reason.',
});
export const WHAT_HAPPENS_DESCRIPTOR = msg({
	message: 'What happens',
	comment: 'Heading above what adding an OpenClaw agent to a community does, before anything is sent.',
});
export const JOIN_SERVER_PART_DESCRIPTOR = msg({
	message:
		'On this server: its bot joins {crew} with the permissions SoloCrew gives its agents, and a text channel named {name} is made there, which its bot can read and write in, as for an agent you create.',
	comment:
		'Under “What happens” on the Add to a community page for an OpenClaw agent. {crew} is the community’s name; {name} the agent’s name, which its channel is named after.',
});
export const JOIN_DEVICE_PART_DESCRIPTOR = msg({
	message:
		'On {device}: OpenClaw’s Discord account {account} gets {crew} among the communities it answers in. There it listens only to you, answers every message in its own channel and, in the community’s other channels, answers when mentioned. SoloCrew changes that one setting with OpenClaw’s own command, only when the gateway’s reload mode applies it without a restart (hybrid, its default, or hot), when it adds this community and changes nothing else the account does, and only after OpenClaw’s dry run of it passes.',
	comment:
		'Under “What happens” on the Add to a community page for an OpenClaw agent. {device} is the Mac it runs on; {account} its OpenClaw Discord account’s ID; {crew} the community’s name. OpenClaw is the name of an agent program, hybrid and hot names of its reload modes; keep them as they are.',
});
export const JOIN_RELOAD_NOTE_DESCRIPTOR = msg({
	message:
		'Current OpenClaw applies it at once, without reconnecting or restarting. An older one may reload its Discord connection instead, which drops this gateway’s Discord accounts for a few seconds: {accounts}. Its other platforms keep running.',
	comment:
		'Under “What happens” on the Add to a community page for an OpenClaw agent. {accounts} lists the gateway’s Discord accounts, each with the agents it serves in parentheses. A gateway is the program that runs the agents.',
});
export const JOIN_STEP_DESCRIPTOR = msg({
	message:
		'{step, select, checking {Checking on {device}…} server {Adding its bot to {crew} and making its channel…} other {Changing its setting on {device}…}}',
	comment:
		'On the Add to a community page for an OpenClaw agent while it is being added. {device} is the Mac it runs on; {crew} the community’s name. Translate each branch.',
});
export const JOIN_CHECKED_DESCRIPTOR = msg({
	message: 'OpenClaw’s dry run: {said}',
	comment:
		'On the Add to a community page for an OpenClaw agent, once OpenClaw checked the change without making it. {said} is what OpenClaw printed, in English.',
});
export const JOIN_WROTE_DESCRIPTOR = msg({
	message: 'OpenClaw: {said}',
	comment:
		'On the Add to a community page for an OpenClaw agent, once OpenClaw made the change. {said} is what OpenClaw printed, in English.',
});
export const JOIN_RELOAD_MODE_DESCRIPTOR = msg({
	message:
		'This gateway’s reload mode is {mode}, under which OpenClaw restarts it to apply a change, or waits for a restart. SoloCrew doesn’t restart a gateway.',
	comment:
		'On the Add to a community page for an OpenClaw agent when its gateway’s reload mode (off, restart, …) would restart it or leave the change waiting. {mode} is the mode’s name in OpenClaw; keep it as it is.',
});
export const JOIN_ACCOUNT_DESCRIPTOR = msg({
	message:
		'{found, select, no_entry {OpenClaw’s Discord account {account} has no settings of its own: it takes them all from the ones its gateway’s Discord accounts share, and SoloCrew doesn’t change those.} keyed {OpenClaw’s Discord account {account} lists communities by name or with “*”, which may cover {crew} already, so SoloCrew doesn’t add another.} shared {OpenClaw’s Discord account {account} answers in the communities its gateway’s Discord accounts share. A list of its own would replace them, so SoloCrew doesn’t add one.} open {OpenClaw’s Discord account {account} answers in every community it is in. Listing {crew} would stop it answering in the others, so SoloCrew doesn’t.} disabled {OpenClaw’s Discord account {account} doesn’t answer in communities: its group policy is disabled.} existing {OpenClaw already has settings for {crew} for its Discord account {account}, which SoloCrew leaves as they are.} changed {OpenClaw’s Discord account {account} has changed since this page read it: its bot, its server, or the agent a new community reaches. Go back and open this page again.} bound {On Discord account {account}, a binding sends messages in {crew} to another agent, so this agent wouldn’t answer there. Choose another community.} elsewhere {OpenClaw’s command line on this agent’s Mac uses another settings file than the one SoloCrew read for this gateway, so SoloCrew changes nothing.} old {This gateway’s OpenClaw can’t add a setting only where there is none yet (config set --expect-current-absent), which SoloCrew needs so that it never replaces settings. Newer versions of OpenClaw have it.} other {Couldn’t read OpenClaw’s settings for its Discord account {account}: {said}}}',
	comment:
		'On the Add to a community page for an OpenClaw agent when its OpenClaw settings would change more than adding the community, when the account isn’t as the page read it any more, when another agent answers in the community, when OpenClaw’s command line on its Mac uses another settings file than the one SoloCrew read, or when its gateway’s OpenClaw is too old to add the setting safely, so nothing is changed. {account} is its OpenClaw Discord account’s ID; {crew} the community’s name; {said} what OpenClaw said, in English. “*” is OpenClaw’s entry for every community, and config set --expect-current-absent its command; keep them as they are. OpenClaw is the name of an agent program, a gateway the program that runs its agents, and a binding its rule for which agent gets an account’s messages. Translate each branch.',
});
export const JOIN_NAME_UNUSABLE_DESCRIPTOR = msg({
	message: 'Its channel is named after it, and this server can’t name a channel {name} in {crew}.',
	comment:
		'On the Add to a community page for an OpenClaw agent when the server wouldn’t accept the agent’s name for its channel, for example because it is too long. {name} is the agent’s name; {crew} the community’s name.',
});
export const JOIN_STOPPED_DESCRIPTOR = msg({
	message:
		'{step, select, device {Couldn’t reach {device}} gateway {OpenClaw’s command didn’t run on {device}} reload_mode {Couldn’t read the gateway’s reload mode} dry_run {OpenClaw’s dry run of the change failed} write {OpenClaw didn’t make the change} apply {OpenClaw saved the change, but its gateway has to restart to apply it, which SoloCrew doesn’t do. Restart it, then try again} read_back {The setting read back doesn’t hold the community} other {It stopped}}: {said}',
	comment:
		'On the Add to a community page for an OpenClaw agent when a step on its Mac stopped. {device} is that Mac; {said} what OpenClaw or the Mac said, in English. Translate each branch.',
});
export const JOIN_NOTHING_SENT_DESCRIPTOR = msg({
	message: 'Nothing was sent to the server, and nothing changed on {device}. Trying again checks again.',
	comment:
		'After the reason a check on the Mac stopped, on the Add to a community page for an OpenClaw agent. {device} is that Mac.',
});
export const JOIN_SERVER_FAILED_DESCRIPTOR = msg({
	message:
		'Stopped while adding its bot to {crew} or making its channel: {error} Trying again continues where it stopped.',
	comment:
		'On the Add to a community page for an OpenClaw agent when a server step failed. {crew} is the community’s name; {error} the server’s reason.',
});
export const JOINED_DESCRIPTOR = msg({
	message: '{name} is in {crew}. It answers you in its own channel.',
	comment:
		'On the Add to a community page for an OpenClaw agent once it was added. {name} is the agent’s name; {crew} the community’s name.',
});
export const JOIN_TO_DESCRIPTOR = msg({
	message: 'Add to {crew}',
	comment: 'Button on the Add to a community page for an OpenClaw agent. {crew} is the chosen community’s name.',
});
export const JOIN_BUSY_DESCRIPTOR = msg({
	message: 'SoloCrew is adding another agent to a community; this one waits for it.',
	comment: 'On the Add to a community page for an OpenClaw agent while another agent is being added to a community.',
});

// fork: the SoloCrew folder’s sync with a private GitHub repository (WorkspaceGitHub).
export const SYNC_LOCAL_DESCRIPTOR = msg({
	message:
		'Only this Mac has it: every minute, SoloCrew saves what changed in it to its history. Adding another Mac connects it to a private GitHub repository, so it syncs with that Mac too.',
	comment:
		'Said under the SoloCrew folder’s history on the Folder tab while the folder isn’t connected to GitHub. SoloCrew commits it every minute either way.',
});
export const SYNC_REPOSITORY_DESCRIPTOR = msg({
	message: 'It syncs with your other Macs through the private GitHub repository {repository}, every minute.',
	comment:
		'Said on the Folder tab once the SoloCrew folder is connected to GitHub. {repository} is owner/name on GitHub.',
});
export const SYNC_LAST_DESCRIPTOR = msg({
	message: 'Last synced {time}.',
	comment: 'On the Folder tab, when the SoloCrew folder’s sync last ended well. {time} is a date and time.',
});
export const SYNC_LAST_LOCAL_DESCRIPTOR = msg({
	message: 'Last saved to its history {time}.',
	comment:
		'On the Folder tab, when the SoloCrew folder’s changes were last committed on this Mac, while it isn’t connected to GitHub. {time} is a date and time.',
});
export const SYNC_NEVER_DESCRIPTOR = msg({
	message: 'Not synced yet.',
	comment: 'On the Folder tab before the SoloCrew folder’s sync has ended well once.',
});
export const SYNC_FAILED_DESCRIPTOR = msg({
	message: 'The last sync failed: {reason}',
	comment:
		'On the Folder tab when the SoloCrew folder’s last sync failed. {reason} is git’s or the sync’s reason, in English.',
});
export const SYNC_KEY_GONE_DESCRIPTOR = msg({
	message:
		'GitHub no longer takes this Mac’s key for the repository: it removes the keys the GitHub CLI added when that sign-in is revoked, which GitHub also does by itself once the GitHub CLI is signed in on more than ten Macs. Add the key again with this Mac’s GitHub sign-in.',
	comment:
		'On the Folder tab when GitHub turned this Mac’s deploy key away at the last sync; a button to add it again follows.',
});
export const ADD_KEY_AGAIN_DESCRIPTOR = msg({
	message: 'Add this Mac’s key again',
	comment: 'Button on the Folder tab that adds this Mac’s key to the SoloCrew folder’s GitHub repository again.',
});
export const SYNC_LEFT_OUT_DESCRIPTOR = msg({
	message: 'These stay on this Mac and don’t sync:',
	comment:
		'On the Folder tab above the files and folders the SoloCrew folder’s sync leaves out on this Mac, one per line.',
});
export const LEFT_OUT_REPOSITORY_DESCRIPTOR = msg({
	message: '{path}: a git repository of its own',
	comment: 'A line under “These stay on this Mac”. {path} is a folder in the SoloCrew folder.',
});
export const LEFT_OUT_LARGE_DESCRIPTOR = msg({
	message: '{path}: over 100 MB',
	comment: 'A line under “These stay on this Mac”. {path} is a file in the SoloCrew folder.',
});
export const LEFT_OUT_KEY_DESCRIPTOR = msg({
	message: '{path}: may hold a key or a password',
	comment:
		'A line under “These stay on this Mac”, for a file named as keys and sign-ins are. {path} is a file in the SoloCrew folder.',
});
export const LEFT_OUT_CONFIG_DESCRIPTOR = msg({
	message: '{path}: a Claude config, with its sign-in and conversations',
	comment: 'A line under “These stay on this Mac”. {path} is a Claude Code config folder inside the SoloCrew folder.',
});
export const LEFT_OUT_SECRET_DESCRIPTOR = msg({
	message:
		'{path}: what its env (or an HTTP hook’s headers) holds stays on this Mac, so your other Macs keep its version from before. Move those values out of settings.json to sync it.',
	comment:
		'A line under “These stay on this Mac”, for a Claude config’s settings.json with anything in its env, or headers an HTTP hook sends, or which can’t be read. Keep env, headers and settings.json as they are.',
});
export const LEFT_OUT_RULE_DESCRIPTOR = msg({
	message: '{path}: a rule leaves it out here (the folder’s own, or one another Mac changed since)',
	comment:
		'A line under “These stay on this Mac”, for a file a .gitignore rule left out until another Mac changed that rule, or one the SoloCrew folder’s own rules leave out. {path} is in the SoloCrew folder.',
});
export const SYNC_CONFLICTS_DESCRIPTOR = msg({
	message: 'Changed on this Mac and another one at the same time, so this Mac’s version was saved beside the other’s:',
	comment: 'On the Folder tab above the conflict copies the SoloCrew folder’s last sync made, one per line.',
});
export const SYNC_NOT_CONNECTED_DESCRIPTOR = msg({
	message: 'The SoloCrew folder isn’t on GitHub yet, so it doesn’t sync with your other Macs.',
	comment:
		'On the Devices tab and the Folder tab when there are devices and the SoloCrew folder isn’t connected to GitHub; a Connect to GitHub button follows.',
});
export const CONNECT_FIRST_DESCRIPTOR = msg({
	message:
		'To sync with other Macs, the SoloCrew folder must be connected to a private GitHub repository first. This takes a minute, once.',
	comment: 'First step of Add a Device while the SoloCrew folder isn’t connected to GitHub.',
});
export const GITHUB_CHECKING_DESCRIPTOR = msg({
	message: 'Looking for a GitHub sign-in on this Mac…',
	comment: 'While SoloCrew asks the GitHub CLI whether this Mac is signed in to GitHub.',
});
export const GITHUB_MISSING_DESCRIPTOR = msg({
	message:
		'SoloCrew makes the repository with the GitHub CLI’s sign-in on this Mac, and the GitHub CLI isn’t installed. Install it with Homebrew in Terminal, sign in, then check again:',
	comment:
		'When the GitHub CLI (gh) isn’t on this Mac; the commands to install it and sign in follow, then Check again.',
});
export const GITHUB_SIGNED_OUT_DESCRIPTOR = msg({
	message:
		'Sign in to GitHub on this Mac with the GitHub CLI in Terminal: it shows a code and opens GitHub’s page to enter it. Then check again:',
	comment: 'When the GitHub CLI isn’t signed in on this Mac; the command to sign in follows, then Check again.',
});
export const GITHUB_NO_REPO_SCOPE_DESCRIPTOR = msg({
	message:
		'{account}’s GitHub sign-in on this Mac can’t make repositories. Give it that access in Terminal, then check again:',
	comment:
		'When the GitHub CLI’s sign-in lacks the repo scope; the command that adds it follows. {account} is a GitHub account name.',
});
export const GITHUB_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t read this Mac’s GitHub sign-in: {reason}',
	comment: 'When the GitHub CLI couldn’t say whether this Mac is signed in. {reason} is why, in English.',
});
export const GITHUB_ACCOUNT_DESCRIPTOR = msg({
	message:
		'This Mac is signed in to GitHub as {account}. SoloCrew uses that sign-in to make the private repository and to add each Mac’s own key to it; it never sees the sign-in itself.',
	comment: 'Before connecting the SoloCrew folder to GitHub. {account} is a GitHub account name.',
});
export const GITHUB_REPOSITORY_DESCRIPTOR = msg({
	message: 'Private repository',
	comment: 'Label of the field with the name of the SoloCrew folder’s GitHub repository.',
});
export const GITHUB_REPOSITORY_NOTE_DESCRIPTOR = msg({
	message:
		'Under {account} on GitHub. An empty repository with this name is used as it is; else SoloCrew makes one, private.',
	comment: 'Under the repository name field. {account} is a GitHub account name.',
});
export const GITHUB_REPOSITORY_INVALID_DESCRIPTOR = msg({
	message: 'Use up to 100 letters (A to Z), digits, ., - or _, not ending in .git.',
	comment: 'Under the repository name field when GitHub wouldn’t take what was typed.',
});
export const CONNECT_DESCRIPTOR = msg({
	message: 'Connect to GitHub',
	comment: 'Button that connects the SoloCrew folder to a private GitHub repository, or shows the steps to.',
});
export const CONNECT_UNFINISHED_DESCRIPTOR = msg({
	message: 'Connecting the SoloCrew folder to {repository} didn’t finish.',
	comment:
		'When an earlier try to connect the SoloCrew folder to GitHub stopped part way. {repository} is owner/name on GitHub.',
});
export const CONNECTING_DESCRIPTOR = msg({
	message:
		'Connecting: the repository, this Mac’s key on it, then the folder’s first push, which takes a while for a big folder.',
	comment: 'While SoloCrew connects the SoloCrew folder to GitHub.',
});
export const CONNECT_NOT_EMPTY_DESCRIPTOR = msg({
	message:
		'{repository} already has something in it. Choose another name: SoloCrew can’t join an existing repository yet.',
	comment: 'When the GitHub repository named isn’t empty. {repository} is owner/name on GitHub.',
});
export const CONNECT_PUBLIC_DESCRIPTOR = msg({
	message: '{repository} is public. Choose another name, or make it private on GitHub first.',
	comment: 'When the GitHub repository named is empty but public. {repository} is owner/name on GitHub.',
});
export const CONNECT_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t connect: {reason}',
	comment:
		'When connecting the SoloCrew folder to GitHub failed; trying again continues where it stopped. {reason} is why, in English.',
});
export const SYNC_READ_FAILED_DESCRIPTOR = msg({
	message: 'Couldn’t read what the SoloCrew folder’s sync last did.',
	comment:
		'On the Folder, Devices or Add a Device view when SoloCrew couldn’t read the sync’s status; Try again follows.',
});
export const CHANGE_CONNECTED_TITLE_DESCRIPTOR = msg({
	message: 'Use another SoloCrew folder?',
	comment: 'Title of the dialog before changing the SoloCrew folder while it syncs with GitHub.',
});
export const CHANGE_CONNECTED_DESCRIPTOR = msg({
	message:
		'This folder syncs with {repository}. Another folder gets a history of its own, not connected to GitHub, and connecting it takes another, empty repository: {repository} can’t be used again.',
	comment:
		'In the dialog before changing the SoloCrew folder while it syncs with GitHub. {repository} is owner/name on GitHub.',
});
export const CHANGE_CONNECTED_CONFIRM_DESCRIPTOR = msg({
	message: 'Choose Another Folder',
	comment: 'Button in that dialog that goes on to choose another SoloCrew folder.',
});
export const SYNC_STOPPED_DESCRIPTOR = msg({
	message:
		'The sync hasn’t run since {time}. It runs every minute while this Mac is awake: check that SoloCrew is allowed in the background in System Settings, General, Login Items.',
	comment:
		'On the Folder tab when the SoloCrew folder’s sync job hasn’t run for over 15 minutes. {time} is a date and time.',
});
export const GITHUB_OTHER_ACCOUNT_DESCRIPTOR = msg({
	message:
		'Connecting the SoloCrew folder began as {account} on GitHub, and this Mac’s GitHub CLI is signed in as {current}. Switch it back in Terminal (or sign in as {account}), then check again:',
	comment:
		'When the GitHub CLI’s account isn’t the one a connect began with; the command to switch follows. {account} and {current} are GitHub account names.',
});
export const SYNC_HELD_DESCRIPTOR = msg({
	message: 'Another Mac added {path}, which this Mac keeps to itself: rename one of them.',
	comment:
		'On the Folder tab, one line per path, while the SoloCrew folder’s sync waits: another Mac has a file where this Mac keeps its own (a repository of its own, a file left out, a Claude config). {path} is in the SoloCrew folder.',
});
export const SYNC_HELD_KEPT_DESCRIPTOR = msg({
	message: 'Another Mac changed {path}, which this Mac keeps at its own version: rename one of them.',
	comment:
		'On the Folder tab, one line per path, while the SoloCrew folder’s sync waits: another Mac changed a file this Mac keeps at its last committed version (too big, or a settings.json with an env). {path} is in the SoloCrew folder.',
});
export const SYNC_HELD_LOCKED_DESCRIPTOR = msg({
	message: 'Another Mac changed {path}, which is locked or read-only on this Mac: unlock it for the sync to go on.',
	comment:
		'On the Folder tab, one line per path, while the SoloCrew folder’s sync waits for a file it can’t write (locked in Finder, or in a folder this Mac can’t write). {path} is in the SoloCrew folder.',
});
export const SYNC_HELD_NOTE_DESCRIPTOR = msg({
	message:
		'Until then, this Mac’s changes wait here. A file kept here for a key or password in it syncs once renamed: move it out of the SoloCrew folder instead.',
	comment: 'On the Folder tab under the lines about what holds the SoloCrew folder’s sync back.',
});

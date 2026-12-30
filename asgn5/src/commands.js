//===============================================
// Command line
//===============================================
// Press / and type something like "weather rain". The game waits while it's open.
//
// commands: { name: { help, options, number, run } }. options: words that can follow the name.
// number: [lowest, highest] if a number can follow it. run(word or number, or undefined) does it and
// returns a text to show, or throws an Error with a text that says what's wrong
const input = document.getElementById('commandInput');
const box = document.getElementById('commandLine');
const list = document.getElementById('commandHelp');

const history = [];          // What was typed before, for the up and down keys
let historyPlace = 0;
let commands = {};
let onChange = () => {};     // Called with true when it opens and false when it closes
let onDone = () => {};       // Called with the text of a command that worked

export function createCommandLine(allCommands, whenChanged, whenDone) {
    commands = allCommands;
    onChange = whenChanged;
    onDone = whenDone;
}

export const isCommandLineOpen = () => box.classList.contains('visible');

export function openCommandLine() {
    if (isCommandLineOpen()) return;
    box.classList.add('visible');
    input.value = '/';
    historyPlace = history.length;
    input.focus();
    showHelp();
    onChange(true);
}

export function closeCommandLine() {
    if (!isCommandLineOpen()) return;
    box.classList.remove('visible');
    input.blur();
    onChange(false);
}

//===============================================
// Understanding what was typed
//===============================================
const split = text => text.trim().replace(/^\/\s*/, '').toLowerCase().split(/\s+/).filter(Boolean);

// The start of a word is enough, if only one word starts like that
function findWord(words, start) {
    if (words.includes(start)) return start;
    const matches = words.filter(word => word.startsWith(start));
    if (matches.length === 1) return matches[0];
    throw new Error(matches.length ? `Which one: ${matches.join(', ')}?` : `There is no "${start}". Try: ${words.join(', ')}`);
}

export function runCommand(text) {
    const [name, value] = split(text);
    const { options = [], number, run } = commands[findWord(Object.keys(commands), name)];
    if (value === undefined) {
        if (number && !options.length) throw new Error(`Type a number from ${number.join(' to ')} after it`);
        return run();
    }
    if (number && Number.isFinite(Number(value))) {
        const [lowest, highest] = number;
        if (value < lowest || value > highest) throw new Error(`The number has to be from ${lowest} to ${highest}`);
        return run(Number(value));
    }
    if (!options.length) throw new Error(number ? `Type a number from ${number.join(' to ')}` : 'Nothing goes after this one');
    return run(findWord(options, value));
}

//===============================================
// Suggestions above the line
//===============================================
function getSuggestions() {
    const words = split(input.value), isNameDone = words.length > 1 || (words.length === 1 && /\s$/.test(input.value));
    if (!isNameDone) {
        return Object.keys(commands).filter(name => name.startsWith(words[0] || ''))
            .map(name => ({ text: `/${name}`, help: commands[name].help, next: ' ' }));
    }
    const command = commands[words[0]];
    if (!command) return [];
    const options = (command.options || []).filter(option => option.startsWith(words[1] || ''));
    if (!options.length && command.number) return [{ text: `/${words[0]}`, help: `A number from ${command.number.join(' to ')}`, next: ' ' }];
    return options.map(option => ({ text: `/${words[0]} ${option}`, help: '', next: '' }));
}

function showHelp(error) {
    list.replaceChildren();
    const addRow = (text, help, className = '') => {
        const row = document.createElement('div'), name = document.createElement('b');
        row.className = className;
        name.textContent = text;
        row.append(name, help);
        list.append(row);
        return row;
    };
    if (error) return addRow('', error, 'error');
    for (const { text, help, next } of getSuggestions()) {
        addRow(text, help).addEventListener('mousedown', (event) => {
            event.preventDefault();  // Keeps the cursor in the line
            input.value = text + next;
            showHelp();
        });
    }
}

//===============================================
// Keys
//===============================================
function showHistory(step) {
    historyPlace = Math.min(Math.max(historyPlace + step, 0), history.length);
    input.value = history[historyPlace] ?? '/';
    showHelp();
}

input.addEventListener('input', () => showHelp());
input.addEventListener('blur', () => { if (document.hasFocus()) closeCommandLine(); });
input.addEventListener('keydown', (event) => {
    event.stopPropagation();  // These keys don't fly the plane
    if (event.key === 'Escape') closeCommandLine();
    if (event.key === 'Tab') {
        event.preventDefault();
        const [first] = getSuggestions();
        if (first) input.value = first.text + first.next;
        showHelp();
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        showHistory(event.key === 'ArrowUp' ? -1 : 1);
    }
    if (event.key === 'Enter') {
        if (!split(input.value).length) return closeCommandLine();
        history.push(input.value);
        historyPlace = history.length;
        try {
            const result = runCommand(input.value);
            closeCommandLine();
            if (result) onDone(result);
        } catch (error) {
            showHelp(error.message);
        }
    }
});

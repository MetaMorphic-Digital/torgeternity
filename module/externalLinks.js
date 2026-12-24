const { DialogV2 } = foundry.applications.api;

let externalLinks;

function createDialog() {
  const dialogOptions = {
    classes: ['torgeternity', 'themed', 'theme-dark', 'externalLinks'],
    window: {
      title: 'torgeternity.dialogWindow.externalLinks.title',
    },
    position: {
      left: 100,
      top: 20,
    },
    content: _loc('torgeternity.dialogWindow.externalLinks.content'),
    buttons: [
      {
        action: 'reference',
        icon: 'fa-solid fa-expand-arrows-alt',
        label: 'torgeternity.dialogWindow.externalLinks.reference',
        callback: () => {
          // We can only inline when the Foundry server is running on HTTP, not HTTPS
          if (location.protocol === 'https:') {
            ui.notifications.info(_loc('torgeternity.notifications.openReference'));
            window.open('http://torg-gamereference.com/index.php', '_blank');
          } else {
            new foundry.applications.sidebar.apps.FrameViewer({  // will be removed in Foundry V15
              url: 'http://torg-gamereference.com/index.php',
              window: {
                title: 'torg game reference',
                resizable: true,
              },
              position: {
                top: 200,
                left: 200,
                width: 520,
                height: 520,
              }
            }).render({ force: true });
          }
        },
      },
      {
        action: 'wiki',
        icon: 'fa-brands fa-readme',
        label: 'Wiki',
        callback: () => {
          ui.notifications.info(_loc('torgeternity.notifications.openWiki'));
          window.open('https://github.com/MetaMorphic-Digital/torgeternity/wiki', '_blank');
        },
      },
      {
        action: 'codex',
        icon: 'fa-solid fa-book',
        label: 'Codex',
        callback: () => {
          ui.notifications.info(_loc('torgeternity.notifications.openCodex'));
          window.open('https://codex.torganized-play.org/', '_blank');
        },
      },
      {
        action: 'discord',
        icon: 'fa-brands fa-discord',
        label: 'Discord',
        callback: () => {
          ui.notifications.info(_loc('torgeternity.notifications.openDiscord'));
          window.open('https://discord.gg/foundryvtt', '_blank');
        },
      },
      {
        action: 'bug',
        icon: 'fa-solid fa-bug',
        label: 'torgeternity.dialogWindow.externalLinks.bug',
        callback: () => {
          ui.notifications.info(_loc('torgeternity.notifications.openIssue'));
          window.open('https://github.com/MetaMorphic-Digital/torgeternity/issues/new', '_blank');
        },
      },
      {
        action: 'publisher',
        cls: 'publisher',
        icon: 'fa-solid systems/torgeternity/images/ulissesLogo.webp', // not FA so ignored
        label: 'torgeternity.dialogWindow.externalLinks.publisher',
        callback: () => {
          ui.notifications.info(_loc('torgeternity.notifications.openUlisses'));
          window.open('https://ulisses-us.com', '_blank');
        },
      },
    ],
  };
  // adding french links (shamelessly)
  if (game.settings.get('core', 'language') === 'fr') {
    dialogOptions.buttons.push({
      icon: 'systems/torgeternity/images/BBE_logo.webp', // not FA so ignored
      label: '<p>Distr. français</p>',
      callback: () => {
        ui.notifications.info(
          'votre navigateur va ouvrir le site de BlackBook Editions dans un nouvel onglet  '
        );
        window.open('https://www.black-book-editions.fr/catalogue.php?id=668', '_blank');
      },
    });
  }
  externalLinks = new DialogV2(dialogOptions);
}

export function initExternalLinks() {

  Hooks.on("renderSettings", async (app, html) => {
    const systemRow = html.querySelectorAll("section.info .system")?.[0];
    if (!systemRow) {
      console.warn('No system button available for links');
      return;
    }
    let button = document.createElement("button");
    button.type = "button";
    button.style.height = "auto";
    button.dataset.action = "showTorgLinks";

    const icon = document.createElement("img");
    icon.setAttribute('src', 'systems/torgeternity/images/te-logo.webp');
    icon.inert = true;
    button.append(icon);
    systemRow.insertAdjacentElement("afterend", button);

    button.addEventListener('click', () => {
      // Create dialog if not done yet
      if (!externalLinks) createDialog();
      externalLinks.render({ force: true })
    })
  })
}
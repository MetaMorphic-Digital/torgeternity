
// Based on JournalEntryPageImageSheet

const { enrichHTML } = foundry.applications.ux.TextEditor;

export class TorgeternityDsrSheet extends foundry.applications.sheets.journal.JournalEntryPageHandlebarsSheet {
  static DEFAULT_OPTIONS = {
    classes: ["dsr"],
    window: {
      icon: "fa-solid fa-image"
    },
    viewPermission: CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED
  };

  /** @inheritDoc */
  static EDIT_PARTS = {
    header: super.EDIT_PARTS.header,
    content: {
      template: "systems/torgeternity/templates/journals/dsrEdit.hbs",
      classes: ["standard-form", "scrollable"],
      scrollable: [""]
    },
    footer: super.EDIT_PARTS.footer
  };

  /** @override */
  static VIEW_PARTS = {
    content: {
      template: "systems/torgeternity/templates/journals/dsrView.hbs",
      root: true
    }
  };


  /* -------------------------------------------- */

  /** @inheritDoc */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.isLimited = this.document.limited;
    context.systemFields = this.page.system.schema.fields;
    context.dsr = this.page.system;
    context.CONFIG = CONFIG.torgeternity;
    context.dsr.enrichedDescription = await enrichHTML(context.dsr.description, { secrets: this.document.isOwner });
    context.dsr.enrichedSuccess = await enrichHTML(context.dsr.success, { secrets: this.document.isOwner });
    context.dsr.enrichedFailure = await enrichHTML(context.dsr.failure, { secrets: this.document.isOwner });
    await this.#prepareStep(context.dsr.stepA);
    await this.#prepareStep(context.dsr.stepB);
    await this.#prepareStep(context.dsr.stepC);
    await this.#prepareStep(context.dsr.stepD);
    return context;
  }

  async #prepareStep(step) {
    step.test1loc = _loc(CONFIG.torgeternity.attributeSkills[step.test1skill]?.label);
    if (step.test1skill) step.test1check = await enrichHTML(`@Check[${step.test1skill}|dn=${step.test1dn}]`, { secrets: this.document.isOwner });
    step.test2loc = _loc(CONFIG.torgeternity.attributeSkills[step.test2skill]?.label);
    if (step.test2skill) step.test2check = await enrichHTML(`@Check[${step.test2skill}|dn=${step.test2dn}]`, { secrets: this.document.isOwner });
    step.enrichedDescription = await enrichHTML(step.description, { secrets: this.document.isOwner });
  }
}
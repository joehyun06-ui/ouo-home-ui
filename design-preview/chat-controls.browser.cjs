// Real pointer paths shared by the chat browser and integration suites.
async function chooseChatTool(page, selector) {
  await page.locator('#chat-tools-button').click();
  await page.locator('#chat-tools-dialog').locator(selector).click();
}
async function chooseMessageAction(article, name) {
  await article.locator('.message-more').click();
  await article.page().locator('#message-options-dialog').getByRole('button', {name, exact:true}).click();
}
module.exports = {chooseChatTool, chooseMessageAction};

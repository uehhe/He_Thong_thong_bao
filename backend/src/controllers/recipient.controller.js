import * as recipientService from '../services/recipient.service.js';

export async function listRecipients(req, res, next) {
  try {
    const result = await recipientService.listRecipients(req.validated.query);
    res.status(200).json({
      success: true,
      data: result.items,
      pagination: result.pagination
    });
  } catch (error) {
    next(error);
  }
}

export async function createRecipient(req, res, next) {
  try {
    const recipient = await recipientService.createSingleRecipient(req.validated.body);
    res.status(201).json({
      success: true,
      data: recipient
    });
  } catch (error) {
    next(error);
  }
}

export async function updateRecipient(req, res, next) {
  try {
    const recipient = await recipientService.updateExistingRecipient(
      req.validated.params.id,
      req.validated.body
    );
    res.status(200).json({
      success: true,
      data: recipient
    });
  } catch (error) {
    next(error);
  }
}

export async function importRecipients(req, res, next) {
  try {
    const result = await recipientService.importRecipientsFromCsv(req.file?.buffer);
    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}

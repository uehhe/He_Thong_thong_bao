import * as campaignService from '../services/campaign.service.js';

export async function createCampaign(req, res, next) {
  try {
    const created = await campaignService.createCampaignWithDeliveries(
      req.validated.body,
      req.admin.id
    );
    res.status(201).json({
      success: true,
      data: created
    });
  } catch (error) {
    next(error);
  }
}

export async function listCampaigns(req, res, next) {
  try {
    const result = await campaignService.listCampaigns(req.validated.query);
    res.status(200).json({
      success: true,
      data: result.items,
      pagination: result.pagination
    });
  } catch (error) {
    next(error);
  }
}

export async function getCampaignById(req, res, next) {
  try {
    const campaign = await campaignService.getCampaignDetail(req.validated.params.id);
    res.status(200).json({
      success: true,
      data: campaign
    });
  } catch (error) {
    next(error);
  }
}

export async function startCampaign(req, res, next) {
  try {
    const result = await campaignService.startCampaign(req.validated.params.id);
    res.status(202).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}

export async function listCampaignDeliveries(req, res, next) {
  try {
    const result = await campaignService.listCampaignDeliveries(
      req.validated.params.id,
      req.validated.query
    );
    res.status(200).json({
      success: true,
      data: result.items,
      pagination: result.pagination
    });
  } catch (error) {
    next(error);
  }
}

export async function retryFailedDeliveries(req, res, next) {
  try {
    const result = await campaignService.retryFailedDeliveries(req.validated.params.id);
    const statusCode = result.retried_count > 0 ? 202 : 200;
    res.status(statusCode).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Types for the Vindral Composer HTTP Web API.
 *
 * @see https://composer.docs.vindral.com/docs/web-api
 */

// ---------------------------------------------------------------------------
// Connector API

export interface VindralConnector {
	Id: string
	Name: string
	IsActive: boolean
	InvokeCount: number
	Description: string
}

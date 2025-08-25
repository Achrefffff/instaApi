-- CreateTable
CREATE TABLE `InstagramSyncStatus` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `igUserId` VARCHAR(191) NOT NULL,
    `lastSyncedAt` DATETIME(3) NULL,
    `lastSyncStatus` VARCHAR(191) NULL,
    `lastSyncNewCount` INTEGER NULL,
    `lastSyncError` VARCHAR(191) NULL,

    UNIQUE INDEX `InstagramSyncStatus_igUserId_key`(`igUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `InstagramSyncStatus` ADD CONSTRAINT `InstagramSyncStatus_igUserId_fkey` FOREIGN KEY (`igUserId`) REFERENCES `InstagramAccount`(`igUserId`) ON DELETE RESTRICT ON UPDATE CASCADE;

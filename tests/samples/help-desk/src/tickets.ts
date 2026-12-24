import {
  ArgumentMetadata, BadRequestException, Body, CallHandler, CanActivate, Controller, Delete, ExecutionContext, Get, HttpCode, Inject, Injectable,
  Module, NestInterceptor, NotFoundException, OnApplicationShutdown, Param, ParseIntPipe, Patch, PipeTransform, Post, Query, SetMetadata, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ArrayMaxSize, IsArray, IsEnum, IsOptional, IsString, Length } from 'class-validator';
import type { Request } from 'express';
import { map, Observable } from 'rxjs';
import { DataSource, Repository } from 'typeorm';
import { Agent, Status, Ticket } from './entities.ts';

class NewTicket {
  @IsString() @Length(3, 80) subject: string;
  @IsOptional() @IsArray() @ArrayMaxSize(3) @IsString({ each: true }) tags: string[] = [];
}
class Change {
  @IsOptional() @IsEnum(Status) status?: Status;
  @IsOptional() @IsString() agent?: string;
}

const Role = (role: string) => SetMetadata('role', role);

@Injectable()
class RoleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext): boolean {
    const wanted = this.reflector.getAllAndOverride<string | undefined>('role', [context.getHandler(), context.getClass()]);
    return !wanted || context.switchToHttp().getRequest<Request>().header('x-role') === wanted;
  }
}

/** Every answer is `{ data }`. */
@Injectable()
class Envelope<T> implements NestInterceptor<T, { data: T }> {
  intercept(_: ExecutionContext, next: CallHandler<T>): Observable<{ data: T }> { return next.handle().pipe(map((data) => ({ data }))); }
}

@Injectable()
class StatusPipe implements PipeTransform<string | undefined, Status | undefined> {
  transform(value: string | undefined, { data }: ArgumentMetadata): Status | undefined {
    if (value === undefined || Object.values<string>(Status).includes(value)) return value as Status | undefined;
    throw new BadRequestException(`${data} must be one of ${Object.values(Status).join(', ')}`);
  }
}

@Injectable()
class Tickets implements OnApplicationShutdown {
  // These need the parameter properties to be there already.
  private readonly tickets: Repository<Ticket> = this.db.getRepository(Ticket);
  private readonly agents: Repository<Agent> = this.db.getRepository(Agent);
  constructor(@Inject('db') private readonly db: DataSource) {}

  add(t: NewTicket): Promise<Ticket> { return this.tickets.save(this.tickets.create({ ...t, agent: null })); }
  list(status?: Status): Promise<Ticket[]> { return this.tickets.find({ where: { status }, order: { id: 'ASC' } }); }
  async one(id: number): Promise<Ticket> {
    const ticket = await this.tickets.findOneBy({ id });
    if (!ticket) throw new NotFoundException(`There is no ticket ${id}`);
    return ticket;
  }
  async change(id: number, { status, agent }: Change): Promise<Ticket> {
    return this.db.transaction(async (db) => {
      const ticket = await this.one(id);
      if (status) ticket.status = status;
      if (agent) ticket.agent = (await db.findOneBy(Agent, { name: agent })) ?? (await db.save(db.create(Agent, { name: agent })));
      return db.save(ticket);
    });
  }
  async remove(id: number): Promise<void> { await this.tickets.remove(await this.one(id)); }
  load(): Promise<{ agent: string; open: number }[]> {
    return this.agents.createQueryBuilder('a').leftJoin('a.tickets', 't', 't.status != :closed', { closed: Status.Closed })
      .select('a.name', 'agent').addSelect('COUNT(t.id)', 'open').groupBy('a.id').orderBy('a.name').getRawMany();
  }
  async onApplicationShutdown(): Promise<void> { await this.db.destroy(); }
}

@Controller('tickets')
@UseGuards(RoleGuard)
@UseInterceptors(Envelope)
class TicketsController {
  constructor(private readonly tickets: Tickets) {}
  @Post() add(@Body() ticket: NewTicket) { return this.tickets.add(ticket); }
  @Get() list(@Query('status', StatusPipe) status?: Status) { return this.tickets.list(status); }
  @Get('load') load() { return this.tickets.load(); }
  @Get(':id') one(@Param('id', ParseIntPipe) id: number) { return this.tickets.one(id); }
  @Patch(':id') change(@Param('id', ParseIntPipe) id: number, @Body() change: Change) { return this.tickets.change(id, change); }
  @Delete(':id') @Role('admin') @HttpCode(204) remove(@Param('id', ParseIntPipe) id: number) { return this.tickets.remove(id); }
}

@Module({
  controllers: [TicketsController],
  providers: [Tickets, { provide: 'db', useFactory: () => new DataSource({ type: 'sqljs', entities: [Agent, Ticket], synchronize: true }).initialize() }],
})
export class AppModule {}
